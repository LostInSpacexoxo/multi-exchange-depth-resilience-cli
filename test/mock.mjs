import nock from "nock";
nock.disableNetConnect();
export const metadata = {
  allPerpMetas: [{ universe: [] }],
  perpDexs: [null],
  spotMeta: {
    tokens: [
      { index: 0, name: "USDC", szDecimals: 6 },
      { index: 1, name: "UBTC", szDecimals: 5 },
    ],
    universe: [{ index: 12, name: "@12", tokens: [1, 0] }],
  },
};
export function intercept(method, reply) {
  return nock(/^https:\/\//)
    .persist()
    .intercept(/.*/, method)
    .reply(function (path, body) {
      return [200, reply(body, path, this.req.headers)];
    });
}
