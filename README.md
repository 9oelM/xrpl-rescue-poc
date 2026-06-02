# Compromised wallet rescue via multisig (XRPL POC)

Scenario from Girin Wallet support: a user's private key was leaked. The user
has assets returning from a DeFi protocol into the compromised account and is
afraid the attacker will sweep the funds the moment they land.

This POC shows how the user can race the attacker by converting the account
into a multisig account whose master key is disabled. After the two rescue
transactions land, the leaked key can no longer move funds on its own.

## What it does

1. Funds a fresh testnet wallet that represents the compromised user.
2. Generates two rescue signer keys the legitimate user controls offline.
3. Submits `SignerListSet` with quorum 2, weight 1 per rescue signer.
4. Submits `AccountSet` with `asfDisableMaster` to retire the leaked key.
5. Asserts the attacker's single signed Payment is rejected with `tefMASTER_DISABLED`.
6. Asserts a Payment signed by both rescue signers via `multisign` succeeds.

## Run it

```bash
cd poc
pnpm install
pnpm start
```

Uses the public XRPL testnet faucet and `wss://s.altnet.rippletest.net:51233`.

## Important caveat

This only helps if the SignerListSet and DisableMaster transactions land
before the attacker spends or installs their own SignerList or RegularKey.
There is no way to undo a leak. The user should also confirm with the DeFi
protocol whether they can cancel the pending withdrawal, and consider whether
sending the rescue payment to a fresh wallet on the same device is enough or
the funds should leave the compromised device entirely.
