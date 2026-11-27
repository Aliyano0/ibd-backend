import http from "http";

const endpoints = [
  { path: "/api/v1/health", method: "GET" },
  { path: "/api/v1/health/db", method: "GET" },
  { path: "/api/v1/products", method: "GET" },
  { path: "/api/v1/categories", method: "GET" },
  { path: "/api/v1/products/slug/dollar-my-pencil", method: "GET" },
];

const results = {
  total: 0,
  success: 0,
  failed: 0,
  times: [],
  errors: [],
};

function makeRequest(endpoint) {
  return new Promise((resolve) => {
    const startTime = Date.now();

    const options = {
      hostname: "localhost",
      port: 5000,
      path: endpoint.path,
      method: endpoint.method,
      headers: {
        "Content-Type": "application/json",
      },
    };

    const req = http.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => {
        data += chunk;
      });
      res.on("end", () => {
        const duration = Date.now() - startTime;
        results.total++;
        results.times.push(duration);

        if (res.statusCode >= 200 && res.statusCode < 300) {
          results.success++;
        } else {
          results.failed++;
          results.errors.push({
            endpoint: endpoint.path,
            status: res.statusCode,
            duration,
          });
        }
        resolve();
      });
    });

    req.on("error", (error) => {
      results.total++;
      results.failed++;
      results.errors.push({
        endpoint: endpoint.path,
        error: error.message,
        duration: Date.now() - startTime,
      });
      resolve();
    });

    req.setTimeout(10000, () => {
      req.destroy();
      results.total++;
      results.failed++;
      results.errors.push({
        endpoint: endpoint.path,
        error: "Timeout",
        duration: 10000,
      });
      resolve();
    });

    req.end();
  });
}

async function runLoadTest(concurrent, totalRequests) {
  console.log(`\n🔥 Load Test: ${totalRequests} requests, ${concurrent} concurrent`);
  console.log("─".repeat(60));

  // Reset results
  results.total = 0;
  results.success = 0;
  results.failed = 0;
  results.times = [];
  results.errors = [];

  const startTime = Date.now();
  const batches = Math.ceil(totalRequests / concurrent);

  for (let batch = 0; batch < batches; batch++) {
    const batchSize = Math.min(concurrent, totalRequests - batch * concurrent);
    const promises = [];

    for (let i = 0; i < batchSize; i++) {
      const endpoint = endpoints[Math.floor(Math.random() * endpoints.length)];
      promises.push(makeRequest(endpoint));
    }

    await Promise.all(promises);
    process.stdout.write(`\rProgress: ${results.total}/${totalRequests} requests`);
  }

  const totalTime = Date.now() - startTime;

  // Calculate statistics
  results.times.sort((a, b) => a - b);
  const avg = results.times.reduce((a, b) => a + b, 0) / results.times.length;
  const min = results.times[0];
  const max = results.times[results.times.length - 1];
  const p50 = results.times[Math.floor(results.times.length * 0.5)];
  const p95 = results.times[Math.floor(results.times.length * 0.95)];
  const p99 = results.times[Math.floor(results.times.length * 0.99)];

  console.log("\n\n📊 Results:");
  console.log("─".repeat(60));
  console.log(`Total Requests:   ${results.total}`);
  console.log(
    `Successful:       ${results.success} (${((results.success / results.total) * 100).toFixed(2)}%)`,
  );
  console.log(
    `Failed:           ${results.failed} (${((results.failed / results.total) * 100).toFixed(2)}%)`,
  );
  console.log(`Total Time:       ${(totalTime / 1000).toFixed(2)}s`);
  console.log(`Requests/sec:     ${(results.total / (totalTime / 1000)).toFixed(2)}`);
  console.log("\n⏱️  Response Times:");
  console.log(`Min:              ${min}ms`);
  console.log(`Average:          ${avg.toFixed(2)}ms`);
  console.log(`Max:              ${max}ms`);
  console.log(`P50 (median):     ${p50}ms`);
  console.log(`P95:              ${p95}ms`);
  console.log(`P99:              ${p99}ms`);

  if (results.errors.length > 0) {
    console.log("\n❌ Errors:");
    results.errors.slice(0, 5).forEach((err, idx) => {
      console.log(`${idx + 1}. ${err.endpoint}: ${err.error || err.status} (${err.duration}ms)`);
    });
    if (results.errors.length > 5) {
      console.log(`... and ${results.errors.length - 5} more errors`);
    }
  }

  console.log("─".repeat(60));
}

async function main() {
  console.log("🚀 Backend Load Testing");
  console.log("Testing endpoints:", endpoints.map((e) => e.path).join(", "));

  // Test 1: Light load
  await runLoadTest(10, 100);
  await new Promise((resolve) => setTimeout(resolve, 2000)); // Wait 2s

  // Test 2: Medium load
  await runLoadTest(25, 250);
  await new Promise((resolve) => setTimeout(resolve, 2000)); // Wait 2s

  // Test 3: Heavy load
  await runLoadTest(50, 500);
  await new Promise((resolve) => setTimeout(resolve, 2000)); // Wait 2s

  // Test 4: Stress test
  await runLoadTest(100, 1000);

  console.log("\n✅ All load tests completed!");
  console.log("\n💡 Check logs for:");
  console.log("  - Slow query warnings (>1000ms)");
  console.log("  - Retry attempts");
  console.log("  - Connection pool metrics");
}

main().catch(console.error);
