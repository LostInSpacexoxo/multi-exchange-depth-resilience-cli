if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Public depth tests require RUN_LIVE_TESTS=1");
  process.exit(1);
}
const { fetchBook, venues } = await import("../dist/index.js");
await Promise.all(
  venues.map(async (venue) => {
    try {
      const b = await fetchBook(venue);
      console.log(venue, b.market, b.bids[0][0], b.asks[0][0]);
    } catch {
      console.error(venue, "public depth check failed");
      process.exitCode = 1;
    }
  }),
);
