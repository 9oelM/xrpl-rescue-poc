import {
  Client,
  Wallet,
  AccountSetAsfFlags,
  multisign,
  xrpToDrops,
  type AccountSet,
  type Payment,
  type SignerListSet,
} from 'xrpl'

const NETWORK_WSS = 'wss://s.altnet.rippletest.net:51233'

const log = (...args: unknown[]) => console.log(...args)
const section = (title: string) => log(`\n===== ${title} =====`)

const assert = (cond: boolean, msg: string) => {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`)
  log(`   PASS: ${msg}`)
}

async function main() {
  log(`Connecting to XRPL Testnet at ${NETWORK_WSS}`)
  const client = new Client(NETWORK_WSS)
  await client.connect()

  try {
    section('Step 1. Fund the soon-to-be-compromised user wallet')
    const { wallet: userWallet } = await client.fundWallet()
    log(`   Account:           ${userWallet.address}`)
    log(`   Master public key: ${userWallet.publicKey}  (this is the leaked key)`)

    section('Step 2. Generate two rescue signer wallets the user controls offline')
    const rescueA = Wallet.generate()
    const rescueB = Wallet.generate()
    log(`   Rescue signer A:   ${rescueA.address}`)
    log(`   Rescue signer B:   ${rescueB.address}`)
    log('   These signer accounts do NOT need to be funded or activated on chain.')

    section('Step 3. Inspect initial account state')
    const initialInfo = await client.request({
      command: 'account_info',
      account: userWallet.address,
    })
    log(`   Flags before lockdown: ${initialInfo.result.account_data.Flags}`)
    log(`   Balance before lockdown: ${initialInfo.result.account_data.Balance} drops`)

    section('Step 4. SignerListSet so any future spend needs BOTH rescue signers')
    const signerListTx: SignerListSet = {
      TransactionType: 'SignerListSet',
      Account: userWallet.address,
      SignerQuorum: 2,
      SignerEntries: [
        { SignerEntry: { Account: rescueA.address, SignerWeight: 1 } },
        { SignerEntry: { Account: rescueB.address, SignerWeight: 1 } },
      ],
    }
    const signerListResult = await client.submitAndWait(signerListTx, {
      wallet: userWallet,
    })
    const signerListCode =
      typeof signerListResult.result.meta === 'object' &&
      signerListResult.result.meta !== null
        ? (signerListResult.result.meta as { TransactionResult?: string })
            .TransactionResult
        : undefined
    log(`   SignerListSet result: ${signerListCode}`)
    assert(
      signerListCode === 'tesSUCCESS',
      'SignerListSet installed by the last legitimate use of the leaked master key',
    )

    section('Step 5. AccountSet: disable the master key so the leaked key cannot single-sign')
    const disableMasterTx: AccountSet = {
      TransactionType: 'AccountSet',
      Account: userWallet.address,
      SetFlag: AccountSetAsfFlags.asfDisableMaster,
    }
    const disableResult = await client.submitAndWait(disableMasterTx, {
      wallet: userWallet,
    })
    const disableCode =
      typeof disableResult.result.meta === 'object' &&
      disableResult.result.meta !== null
        ? (disableResult.result.meta as { TransactionResult?: string })
            .TransactionResult
        : undefined
    log(`   DisableMaster result: ${disableCode}`)
    assert(
      disableCode === 'tesSUCCESS',
      'Master key disabled. The compromised account is now fully locked behind the SignerList.',
    )

    const afterInfo = await client.request({
      command: 'account_info',
      account: userWallet.address,
    })
    log(`   Flags after lockdown:  ${afterInfo.result.account_data.Flags}`)

    section('Step 6. Attacker scenario: try to drain funds with the leaked master key alone')
    const burnAddress = 'rrrrrrrrrrrrrrrrrrrrBZbvji'
    const attackerPayment: Payment = {
      TransactionType: 'Payment',
      Account: userWallet.address,
      Destination: burnAddress,
      Amount: xrpToDrops('5'),
    }
    const preparedAttack = await client.autofill(attackerPayment)
    const signedByAttacker = userWallet.sign(preparedAttack)
    const attackerSubmit = await client.submit(signedByAttacker.tx_blob)
    const attackerEngineResult = attackerSubmit.result.engine_result
    log(`   engine_result:         ${attackerEngineResult}`)
    log(`   engine_result_message: ${attackerSubmit.result.engine_result_message}`)
    assert(
      attackerEngineResult === 'tefMASTER_DISABLED',
      'Attacker single-signed Payment is rejected with tefMASTER_DISABLED',
    )

    section('Step 7. Legit owner rescues funds via multisig (both rescue signers sign)')
    const safeWallet = Wallet.generate()
    log(`   Safe destination: ${safeWallet.address}`)
    const rescuePayment: Payment = {
      TransactionType: 'Payment',
      Account: userWallet.address,
      Destination: safeWallet.address,
      Amount: xrpToDrops('25'),
    }
    const preparedMultisig = await client.autofill(rescuePayment, 2)
    const signedByA = rescueA.sign(preparedMultisig, true)
    const signedByB = rescueB.sign(preparedMultisig, true)
    const combinedBlob = multisign([signedByA.tx_blob, signedByB.tx_blob])
    const multisigSubmit = await client.submitAndWait(combinedBlob)
    const multisigCode =
      typeof multisigSubmit.result.meta === 'object' &&
      multisigSubmit.result.meta !== null
        ? (multisigSubmit.result.meta as { TransactionResult?: string })
            .TransactionResult
        : undefined
    log(`   Multisig payment result: ${multisigCode}`)
    assert(
      multisigCode === 'tesSUCCESS',
      'Rescue payment with both signers succeeded. Funds are out of the compromised account.',
    )

    section('Summary')
    log('   Original master key (leaked) can no longer move funds.')
    log('   Spend now requires both rescue signer signatures (quorum=2).')
    log('   Caveat: SignerListSet and DisableMaster were the last two transactions')
    log('   the leaked key signed. They must be broadcast BEFORE the attacker does')
    log('   anything else, otherwise the attacker can pre-empt the rescue.')
  } finally {
    await client.disconnect()
  }
}

main().catch((err) => {
  console.error('\nPOC failed:', err)
  process.exit(1)
})
