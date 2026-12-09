import {
  AccountRole, address, appendTransactionMessageInstructions, compileTransaction, createTransactionMessage,
  getAddressEncoder, getBase64EncodedWireTransaction, getTransactionEncoder, getU64Encoder, pipe,
  setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  type Address, type BlockhashLifetimeConstraint, type Instruction,
} from "@solana/kit";
import { discriminator, FORK_PROGRAM, forkPdas, MAX_TX_BYTES } from "./fork-open.ts";
import { createAtaIdempotentIx, setComputeUnitLimitIx, tokenAta, tokenTransferIx, type SwapDirection } from "./instructions.ts";

const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const { READONLY, READONLY_SIGNER, WRITABLE, WRITABLE_SIGNER } = AccountRole;
const DIRECTION: Record<SwapDirection, number> = { UsdcToYes: 0, UsdcToNo: 1, YesToUsdc: 2, NoToUsdc: 3 };

type OutcomeAccount = "missing" | "existing" | { closeAuthority: Address };
type ForkAction =
  | { type: "swap"; direction: SwapDirection; amountIn: bigint; minOutput: bigint }
  | { type: "claim" };

export type ForkTradeParams = {
  trader: Address;
  marketId: bigint;
  collateralMint: Address;
  /** The connected cluster's Kora payer, payment wallet, and fee quote (USDC base units). */
  kora: { feePayer: Address; paymentWallet: Address; fee: bigint };
  /** Read the Trader's canonical YES and NO ATAs before building, including any explicit close authority. */
  outcomeAccounts: { yes: OutcomeAccount; no: OutcomeAccount };
  blockhash: BlockhashLifetimeConstraint;
  action: ForkAction;
};

const meta = (address: Address, role: AccountRole) => ({ address, role });

/** Build an unsigned fork transaction. The Trader and Kora must separately sign it before submission. */
export async function buildForkTradeTransaction(a: ForkTradeParams): Promise<string> {
  const { action, trader, collateralMint, kora } = a;
  if (trader === kora.feePayer || kora.fee <= 0n) throw new Error("A separate sponsor and a positive USDC fee are required.");
  const market = await forkPdas.market(a.marketId);
  const [yesMint, noMint, vault, traderUsdc, koraUsdc] = await Promise.all([
    forkPdas.yesMint(market),
    forkPdas.noMint(market),
    forkPdas.marketVault(market),
    tokenAta(trader, collateralMint),
    tokenAta(kora.paymentWallet, collateralMint),
  ]);
  if (traderUsdc === koraUsdc) throw new Error("Kora's payment wallet must differ from the Trader.");
  const [yes, no] = await Promise.all([tokenAta(trader, yesMint), tokenAta(trader, noMint)]);

  const instructions: Instruction[] = [setComputeUnitLimitIx(1_400_000)];
  const closes: Instruction[] = [];
  for (const { account, mint, ata } of [
    { account: a.outcomeAccounts.yes, mint: yesMint, ata: yes },
    { account: a.outcomeAccounts.no, mint: noMint, ata: no },
  ]) {
    if (account === "missing") {
      const create = await createAtaIdempotentIx(kora.feePayer, trader, mint);
      // Use Create so a race with a Trader-funded account fails atomically before assigning rent.
      instructions.push({ ...create, data: Uint8Array.of(0) }, {
        programAddress: TOKEN_PROGRAM,
        accounts: [meta(ata, WRITABLE), meta(trader, READONLY_SIGNER)],
        // SPL SetAuthority(6), CloseAccount(3), Some(1).
        data: Uint8Array.of(6, 3, 1, ...getAddressEncoder().encode(kora.feePayer)),
      });
    }
    if (action.type === "claim" && (account === "missing" || (typeof account === "object" && account.closeAuthority === kora.feePayer))) {
      closes.push({
        programAddress: TOKEN_PROGRAM,
        accounts: [meta(ata, WRITABLE), meta(kora.feePayer, WRITABLE), meta(kora.feePayer, READONLY_SIGNER)],
        data: Uint8Array.of(9),
      });
    }
  }

  const swap = action.type === "swap";
  const u64 = getU64Encoder();
  instructions.push({
    programAddress: FORK_PROGRAM,
    accounts: [
      meta(trader, WRITABLE_SIGNER), meta(market, swap ? WRITABLE : READONLY), meta(collateralMint, READONLY),
      meta(yesMint, WRITABLE), meta(noMint, WRITABLE), meta(vault, WRITABLE),
      ...(swap
        ? [meta(traderUsdc, WRITABLE), meta(yes, WRITABLE), meta(no, WRITABLE), meta(await forkPdas.feeVault(market), WRITABLE)]
        : [meta(yes, WRITABLE), meta(no, WRITABLE), meta(traderUsdc, WRITABLE)]),
      meta(TOKEN_PROGRAM, READONLY),
    ],
    data: swap
      ? Uint8Array.of(...await discriminator("swap"), DIRECTION[action.direction], ...u64.encode(action.amountIn), ...u64.encode(action.minOutput))
      : Uint8Array.of(...await discriminator("claim_winnings"), ...u64.encode(0n)),
  });
  instructions.push(...closes, tokenTransferIx({ source: traderUsdc, destination: koraUsdc, owner: trader, amount: kora.fee }));

  const transaction = pipe(
    createTransactionMessage({ version: 0 }),
    message => setTransactionMessageFeePayer(kora.feePayer, message),
    message => setTransactionMessageLifetimeUsingBlockhash(a.blockhash, message),
    message => appendTransactionMessageInstructions(instructions, message),
    compileTransaction,
  );
  if (getTransactionEncoder().encode(transaction).length > MAX_TX_BYTES) throw new Error("The fork transaction exceeds Solana's packet size.");
  return getBase64EncodedWireTransaction(transaction);
}
