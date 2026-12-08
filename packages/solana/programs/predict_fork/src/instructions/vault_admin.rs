//! LP vault: creation, and the settings only the authority (the Squads 2-of-3) holds.

use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::errors::VaultError;
use crate::vault::*;

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(init, payer = payer, space = Vault::LEN, seeds = [VAULT_SEED], bump)]
    pub vault: Box<Account<'info, Vault>>,

    pub collateral_mint: Box<Account<'info, Mint>>,

    #[account(
        init, payer = payer,
        mint::decimals = collateral_mint.decimals,
        mint::authority = vault,
        seeds = [SHARE_MINT_SEED], bump,
    )]
    pub share_mint: Box<Account<'info, Mint>>,

    #[account(
        init, payer = payer,
        token::mint = collateral_mint, token::authority = vault,
        seeds = [VAULT_USDC_SEED], bump,
    )]
    pub usdc: Box<Account<'info, TokenAccount>>,

    #[account(
        init, payer = payer,
        token::mint = collateral_mint, token::authority = vault,
        seeds = [QUEUE_USDC_SEED], bump,
    )]
    pub queue_usdc: Box<Account<'info, TokenAccount>>,

    #[account(
        init, payer = payer,
        token::mint = share_mint, token::authority = vault,
        seeds = [SHARE_ESCROW_SEED], bump,
    )]
    pub share_escrow: Box<Account<'info, TokenAccount>>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

/// First caller wins, so run it atomically with the deploy. `authority` is the Squads vault.
pub fn initialize_vault(
    ctx: Context<InitializeVault>,
    authority: Pubkey,
    opener: Pubkey,
    product_recipient: Pubkey,
    tvl_cap: u64,
    first_epoch_end_ts: i64,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(first_epoch_end_ts > now, VaultError::GameDayEnded);
    let (cm, sm, u, q, e) = (
        ctx.accounts.collateral_mint.key(),
        ctx.accounts.share_mint.key(),
        ctx.accounts.usdc.key(),
        ctx.accounts.queue_usdc.key(),
        ctx.accounts.share_escrow.key(),
    );
    let v = &mut ctx.accounts.vault;
    v.authority = authority;
    v.collateral_mint = cm;
    v.share_mint = sm;
    v.usdc = u;
    v.queue_usdc = q;
    v.share_escrow = e;
    v.opener = opener;
    v.product_recipient = product_recipient;
    v.tvl_cap = tvl_cap;
    v.allowlist_on = true; // the treasury only, until the legal gate clears
    v.epoch = 0;
    v.epoch_end_ts = first_epoch_end_ts;
    v.epoch_nav = 0;
    v.bump = ctx.bumps.vault;
    Ok(())
}

#[derive(Accounts)]
pub struct VaultAdmin<'info> {
    #[account(mut, address = vault.authority @ VaultError::NotAuthority)]
    pub authority: Signer<'info>,

    #[account(mut, seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default)]
pub struct VaultConfigUpdate {
    pub tvl_cap: Option<u64>,
    pub allowlist_on: Option<bool>,
    pub opener: Option<Pubkey>,
    pub product_recipient: Option<Pubkey>,
}

pub fn set_vault_config(ctx: Context<VaultAdmin>, u: VaultConfigUpdate) -> Result<()> {
    let v = &mut ctx.accounts.vault;
    if let Some(x) = u.tvl_cap {
        v.tvl_cap = x;
    }
    if let Some(x) = u.allowlist_on {
        v.allowlist_on = x;
    }
    if let Some(x) = u.opener {
        v.opener = x;
    }
    if let Some(x) = u.product_recipient {
        v.product_recipient = x;
    }
    emit!(VaultConfigChanged {
        tvl_cap: v.tvl_cap,
        allowlist_on: v.allowlist_on,
        opener: v.opener,
        product_recipient: v.product_recipient,
        by: ctx.accounts.authority.key(),
    });
    Ok(())
}

#[derive(Accounts)]
#[instruction(key: Pubkey)]
pub struct AllowDepositor<'info> {
    #[account(mut, address = vault.authority @ VaultError::NotAuthority)]
    pub authority: Signer<'info>,

    #[account(seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,

    #[account(
        init_if_needed, payer = authority, space = Allow::LEN,
        seeds = [ALLOW_SEED, key.as_ref()], bump,
    )]
    pub allow: Box<Account<'info, Allow>>,

    pub system_program: Program<'info, System>,
}

pub fn allow_depositor(ctx: Context<AllowDepositor>, key: Pubkey) -> Result<()> {
    ctx.accounts.allow.key = key;
    emit!(AllowlistChanged { key, allowed: true, by: ctx.accounts.authority.key() });
    Ok(())
}

#[derive(Accounts)]
#[instruction(key: Pubkey)]
pub struct DisallowDepositor<'info> {
    #[account(mut, address = vault.authority @ VaultError::NotAuthority)]
    pub authority: Signer<'info>,

    #[account(seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,

    #[account(mut, close = authority, seeds = [ALLOW_SEED, key.as_ref()], bump)]
    pub allow: Box<Account<'info, Allow>>,
}

pub fn disallow_depositor(ctx: Context<DisallowDepositor>, key: Pubkey) -> Result<()> {
    emit!(AllowlistChanged { key, allowed: false, by: ctx.accounts.authority.key() });
    Ok(())
}
