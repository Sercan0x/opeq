export const XSTOCK_ISSUER = Object.freeze({
  mintAuthority: "7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj",
  freezeAuthority: "91XxqBuCppj6vL9zTqjB651Fb6GoNgv2NU4o7aAueZ8c",
  delegate: "FKyWvdEc677LgDJj7aZaPuq2GAe2RCcdqmk3R2NcoxPC",
});

export const XSTOCK_ISSUERS = Object.freeze([
  XSTOCK_ISSUER,
  Object.freeze({
    mintAuthority: "7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj",
    freezeAuthority: "JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs",
    delegate: "5aMNNLQJwAEeoemTEMkv5NVjqKwvvefRYCQ5Z67HFvEq",
  }),
]);

export const STOCKS = Object.freeze([
  ["XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB", "TSLAx", "Tesla", "Tesla shares"],
  ["Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", "NVDAx", "NVIDIA", "NVIDIA shares"],
  ["XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp", "AAPLx", "Apple", "Apple shares"],
  ["XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX", "MSFTx", "Microsoft", "Microsoft shares"],
  ["XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN", "GOOGLx", "Alphabet", "Alphabet shares"],
  ["Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg", "AMZNx", "Amazon", "Amazon shares"],
  ["Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu", "METAx", "Meta", "Meta shares"],
  ["XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W", "SPYx", "S&P 500 ETF", "SPDR S&P 500 ETF units"],
  ["Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ", "QQQx", "Nasdaq 100 ETF", "Invesco QQQ ETF units"],
  ["Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu", "COINx", "Coinbase", "Coinbase shares"],
  ["XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1", "CRCLx", "Circle", "Circle shares"],
  ["XsvNBAYkrDRNhA7wPHQfX3ZUXZyZLdnCQDfHZ56bzpg", "HOODx", "Robinhood", "Robinhood shares"],
  ["XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ", "MSTRx", "Strategy", "Strategy shares"],
  ["Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re", "GLDx", "Gold ETF", "SPDR Gold Shares ETF units"],
].map(([mint, symbol, name, tracks]) => Object.freeze({ mint, symbol, name, tracks })));

const BY_MINT = new Map(STOCKS.map((s) => [s.mint, s]));
export const stockOf = (mint) => BY_MINT.get(mint) || null;
export const isStock = (mint) => BY_MINT.has(mint);

export function issuedByBacked(facts) {
  return !!facts && XSTOCK_ISSUERS.some((k) => facts.mintAuthorityKey === k.mintAuthority && facts.freezeAuthorityKey === k.freezeAuthority && facts.delegateKey === k.delegate);
}

export function stockFor(mint, facts) {
  return isStock(mint) && issuedByBacked(facts) ? stockOf(mint) : null;
}
