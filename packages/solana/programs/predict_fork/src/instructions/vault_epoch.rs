//! LP vault: `roll_epoch`, the only place shares are minted or burned.
//!
//! Permissionless, from the game day's end, and failing while any market the vault seeded
//! is open. The queue runs at plain-USDC NAV (idle USDC over shares). Each call takes a
//! batch of queue entries as remaining accounts, three per entry:
//! `[entry, owner wallet (rent back), owner's share account (deposits) or USDC account
//! (withdrawals)]`, the deposits first (`n_deposits` of them). Calling with `finish`
//! once the queue is empty (or after the grace period) starts the next game day.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, MintTo, Token, TokenAccount, Transfer};

use crate::errors::VaultError;
use crate::vault::*;
use crate::vault_math::{shares_for_deposit, usdc_for_shares};

#[derive(Accounts)]
pub struct RollEpoch<'info> {
    pub caller: Signer<'info>,

    #[account(mut, seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,

    #[account(mut, address = vault.share_mint)]
    pub share_mint: Box<Account<'info, Mint>>,

    #[account(mut, address = vault.usdc)]
    pub usdc: Box<Account<'info, TokenAccount>>,

    #[account(mut, address = vault.queue_usdc)]
    pub queue_usdc: Box<Account<'info, TokenAccount>>,

    #[account(mut, address = vault.share_escrow)]
    pub share_escrow: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

pub fn roll_epoch<'info>(
    ctx: Context<'info, RollEpoch<'info>>,
    n_deposits: u8,
    finish: bool,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let (bump, epoch_end) = (ctx.accounts.vault.bump, ctx.accounts.vault.epoch_end_ts);
    require!(now >= epoch_end, VaultError::GameDayNotEnded);
    require!(ctx.accounts.vault.open_markets == 0, VaultError::MarketsOpen);

    let seeds_arr = [VAULT_SEED, std::slice::from_ref(&bump)];
    let signer: &[&[&[u8]]] = &[&seeds_arr];
    let tp = ctx.accounts.token_program.key();
    let rem = ctx.remaining_accounts;
    require!(rem.len() % 3 == 0, VaultError::BadQueueEntry);

    let mut nav = ctx.accounts.usdc.amount;
    let mut total = ctx.accounts.share_mint.supply;

    for (i, c) in rem.chunks(3).enumerate() {
        let wallet = &c[1];
        if i < n_deposits as usize {
            let mut entry = Account::<QueuedDeposit>::try_from(&c[0])
                .map_err(|_| error!(VaultError::BadQueueEntry))?;
            let dest = Account::<TokenAccount>::try_from(&c[2])
                .map_err(|_| error!(VaultError::BadQueueEntry))?;
            require_keys_eq!(entry.owner, wallet.key(), VaultError::BadQueueEntry);
            require_keys_eq!(dest.owner, entry.owner, VaultError::BadQueueEntry);
            require_keys_eq!(dest.mint, ctx.accounts.vault.share_mint, VaultError::BadQueueEntry);
            let amount = entry.amount;
            // Nothing to mint (price too high for the amount): leave it queued; the
            // depositor can cancel.
            let Some(shares) = shares_for_deposit(amount, nav, total) else {
                continue;
            };
            token::transfer(
                CpiContext::new_with_signer(
                    tp,
                    Transfer {
                        from: ctx.accounts.queue_usdc.to_account_info(),
                        to: ctx.accounts.usdc.to_account_info(),
                        authority: ctx.accounts.vault.to_account_info(),
                    },
                    signer,
                ),
                amount,
            )?;
            token::mint_to(
                CpiContext::new_with_signer(
                    tp,
                    MintTo {
                        mint: ctx.accounts.share_mint.to_account_info(),
                        to: dest.to_account_info(),
                        authority: ctx.accounts.vault.to_account_info(),
                    },
                    signer,
                ),
                shares,
            )?;
            nav += amount;
            total += shares;
            let v = &mut ctx.accounts.vault;
            v.queued_deposit_total -= amount;
            v.pending_deposits -= 1;
            entry.close(wallet.to_account_info())?;
        } else {
            let mut entry = Account::<QueuedWithdrawal>::try_from(&c[0])
                .map_err(|_| error!(VaultError::BadQueueEntry))?;
            let dest = Account::<TokenAccount>::try_from(&c[2])
                .map_err(|_| error!(VaultError::BadQueueEntry))?;
            require_keys_eq!(entry.owner, wallet.key(), VaultError::BadQueueEntry);
            require_keys_eq!(dest.owner, entry.owner, VaultError::BadQueueEntry);
            require_keys_eq!(dest.mint, ctx.accounts.vault.collateral_mint, VaultError::BadQueueEntry);
            let shares = entry.shares;
            let payout = usdc_for_shares(shares, nav, total);
            require!(payout <= nav, VaultError::BadQueueEntry);
            token::burn(
                CpiContext::new_with_signer(
                    tp,
                    Burn {
                        mint: ctx.accounts.share_mint.to_account_info(),
                        from: ctx.accounts.share_escrow.to_account_info(),
                        authority: ctx.accounts.vault.to_account_info(),
                    },
                    signer,
                ),
                shares,
            )?;
            if payout > 0 {
                token::transfer(
                    CpiContext::new_with_signer(
                        tp,
                        Transfer {
                            from: ctx.accounts.usdc.to_account_info(),
                            to: dest.to_account_info(),
                            authority: ctx.accounts.vault.to_account_info(),
                        },
                        signer,
                    ),
                    payout,
                )?;
            }
            nav -= payout;
            total -= shares;
            let v = &mut ctx.accounts.vault;
            v.queued_withdraw_shares -= shares;
            v.pending_withdrawals -= 1;
            entry.close(wallet.to_account_info())?;
        }
    }

    if finish {
        let v = &mut ctx.accounts.vault;
        require!(
            v.pending_deposits + v.pending_withdrawals == 0
                || now >= epoch_end + ROLL_GRACE_SECS,
            VaultError::QueueNotEmpty
        );
        let mut next = epoch_end + EPOCH_SECS;
        while next <= now {
            next += EPOCH_SECS;
        }
        v.epoch += 1;
        v.epoch_nav = nav;
        v.epoch_end_ts = next;
        emit!(EpochRolled { epoch: v.epoch, nav, total_shares: total, next_epoch_end_ts: next });
    }
    Ok(())
}
