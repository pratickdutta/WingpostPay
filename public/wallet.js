/* Wallet adapters. Each one: detect, ask for an address, sign one transaction. Keys never leave the wallet. */
(function () {
  'use strict';
  const PASSPHRASE = 'Test SDF Network ; September 2015';
  // Extensions report errors as strings, {message} or thrown values.
  const fail = (error, fallback) => { const m = typeof error === 'string' ? error : error && error.message; throw new Error(m || fallback); };
  const REJECTED = 'The request was rejected in the wallet.';

  const WALLETS = [
    {
      id: 'freighter', name: 'Varial', install: 'https://varialwallet.com/',
      // Without the extension this call may never answer, so give it two seconds.
      available: async () => Boolean(window.freighterApi && (await Promise.race([window.freighterApi.isConnected(), new Promise((r) => setTimeout(r, 2000, {}))])).isConnected),
      async connect() {
        const r = await window.freighterApi.requestAccess();
        if (r.error || !r.address) fail(r.error, REJECTED);
        return r.address;
      },
      async sign(xdr, address) {
        const r = await window.freighterApi.signTransaction(xdr, { networkPassphrase: PASSPHRASE, address });
        if (r.error || !r.signedTxXdr) fail(r.error, REJECTED);
        if (r.signerAddress && r.signerAddress !== address) throw new Error('Varial signed with a different account. Select the account you connected and try again.');
        return r.signedTxXdr;
      },
      // The account open in the extension now, or '' when it will not say (locked).
      current: async () => (window.freighterApi ? (await window.freighterApi.getAddress()).address || '' : ''),
    },
    {
      id: 'xbull', name: 'xBull', install: 'https://xbull.app/',
      available: async () => Boolean(window.xBullSDK),
      async connect() { await window.xBullSDK.connect({ canRequestPublicKey: true, canRequestSign: true }); return window.xBullSDK.getPublicKey(); },
      sign: (xdr, address) => window.xBullSDK.signXDR(xdr, { network: PASSPHRASE, publicKey: address }),
    },
    {
      id: 'rabet', name: 'Rabet', install: 'https://rabet.io/',
      available: async () => Boolean(window.rabet),
      async connect() { const r = await window.rabet.connect(); if (!r.publicKey) fail(r.error, REJECTED); return r.publicKey; },
      async sign(xdr) { const r = await window.rabet.sign(xdr, 'testnet'); if (!r.xdr) fail(r.error, REJECTED); return r.xdr; },
    },
    {
      // Web wallet in a popup, so there is nothing to install.
      id: 'albedo', name: 'Albedo', install: 'https://albedo.link/',
      available: async () => Boolean(window.albedo),
      async connect() { return (await window.albedo.publicKey({})).pubkey; },
      async sign(xdr, address) { return (await window.albedo.tx({ xdr, pubkey: address, network: 'testnet' })).signed_envelope_xdr; },
    },
  ];

  window.PAWallets = WALLETS;
})();
