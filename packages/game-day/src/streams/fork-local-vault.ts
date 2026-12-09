import { createHash } from "node:crypto";
import { FORK_PROGRAM, tokenAta } from "@flashstep/predict-client";
import { type Address, type createSolanaRpc, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import type { LiquidityVaultPosition } from "~/screen-model/types";

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const key = getAddressDecoder();
const keyBytes = getAddressEncoder();
const pda = async (seed: string, owner?: Address) => (await getProgramDerivedAddress({
  programAddress: FORK_PROGRAM,
  seeds: owner ? [Buffer.from(seed), keyBytes.encode(owner)] : [Buffer.from(seed)],
}))[0];
const discriminator = (type: string) => createHash("sha256").update(`account:${type}`).digest().subarray(0, 8);
const units = (amount: bigint) => Number(amount) / 1_000_000;

export function vaultPosition({ shares, supply, idle, epochNav, outstanding, deposit, withdrawal }: {
  shares: bigint; supply: bigint; idle: bigint; epochNav: bigint; outstanding: bigint; deposit: bigint; withdrawal: bigint;
}): LiquidityVaultPosition {
  const held = shares + withdrawal;
  const proportional = (value: bigint) => supply > 0n ? units(value * held / supply) : 0;
  const queued: LiquidityVaultPosition["queued"] = [];
  if (deposit > 0n) queued.push({ kind: "deposit", amount: units(deposit) });
  if (withdrawal > 0n) queued.push({ kind: "withdrawal", amount: units(withdrawal) });
  return {
    shares: units(held),
    lastEpochValue: proportional(epochNav),
    // Outstanding market principal contributes at cost until it returns to idle USDC.
    estimatedValue: proportional(idle + outstanding),
    feesToday: null, // Fee sweeps credit USDC without retaining a per-epoch subtotal.
    atRisk: proportional(outstanding),
    queued,
  };
}

export async function readLocalVault(rpc: ReturnType<typeof createSolanaRpc>, owner: Address, collateral: Address) {
  const [vault, mint, usdc, deposit, withdrawal] = await Promise.all([
    pda("vault_state"), pda("share_mint"), pda("vault_usdc"), pda("qdep", owner), pda("qwd", owner),
  ]);
  const shares = await tokenAta(owner, mint);
  const { value: [vaultAccount, mintAccount, idleAccount, shareAccount, depositAccount, withdrawalAccount] } = await rpc.getMultipleAccounts(
    [vault, mint, usdc, shares, deposit, withdrawal], { encoding: "base64", commitment: "confirmed" },
  ).send({ abortSignal: AbortSignal.timeout(8_000) });
  type Account = typeof vaultAccount;
  function data(account: Account, program: string, size: number) {
    if (account?.owner !== program) return undefined;
    const bytes = Buffer.from(account.data[0], "base64");
    return bytes.length === size ? bytes : undefined;
  }
  function anchorAccount(account: Account, size: number, type: string) {
    const bytes = data(account, FORK_PROGRAM, size);
    return bytes?.subarray(0, 8).equals(discriminator(type)) ? bytes : undefined;
  }
  function tokenAmount(account: Account, tokenMint: Address, tokenOwner: Address) {
    const bytes = data(account, TOKEN_PROGRAM, 165);
    if (!bytes || key.decode(bytes.subarray(0, 32)) !== tokenMint || key.decode(bytes.subarray(32, 64)) !== tokenOwner) return undefined;
    return bytes.readBigUInt64LE(64);
  }
  function queueAmount(account: Account, type: "QueuedDeposit" | "QueuedWithdrawal") {
    const bytes = anchorAccount(account, 48, type);
    return bytes && key.decode(bytes.subarray(8, 40)) === owner ? bytes.readBigUInt64LE(40) : undefined;
  }

  const vaultData = anchorAccount(vaultAccount, 334, "Vault");
  const mintData = data(mintAccount, TOKEN_PROGRAM, 82);
  const idle = tokenAmount(idleAccount, collateral, vault);
  if (!vaultData || !mintData || idle === undefined || mintData[44] !== 6) return undefined;
  if ([collateral, mint, usdc].some((keyAddress, i) => key.decode(vaultData.subarray(40 + 32 * i, 72 + 32 * i)) !== keyAddress)) return undefined;
  const held = tokenAmount(shareAccount, mint, owner) ?? 0n;
  const queuedDeposit = queueAmount(depositAccount, "QueuedDeposit") ?? 0n;
  const queuedWithdrawal = queueAmount(withdrawalAccount, "QueuedWithdrawal") ?? 0n;
  if (held === 0n && queuedDeposit === 0n && queuedWithdrawal === 0n) return undefined;

  return vaultPosition({
    shares: held, supply: mintData.readBigUInt64LE(36), idle, epochNav: vaultData.readBigUInt64LE(289),
    outstanding: vaultData.readBigUInt64LE(301), deposit: queuedDeposit, withdrawal: queuedWithdrawal,
  });
}
