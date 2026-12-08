//! The Readings program. Empty on purpose: later tickets add Samples, Readings and the allowlist.
use anchor_lang::prelude::*;

declare_id!("6hiKd72ZsSbxwphLxefNi1Vvg311P4Re7g7GUo1Cd7fN");

#[program]
pub mod readings {
    use super::*;

    /// Does nothing. Lets tests prove the program loads and runs until real instructions land.
    pub fn noop(_ctx: Context<Noop>) -> Result<()> {
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Noop<'info> {
    pub signer: Signer<'info>,
}
