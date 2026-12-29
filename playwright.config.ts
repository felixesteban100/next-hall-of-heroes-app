import { defineConfig } from "playwright/test";

export default defineConfig({
    testDir: "./tests/e2e",
    fullyParallel: false,
    forbidOnly: Boolean(process.env.CI),
    retries: 0,
    workers: 1,
    reporter: [["list"]],
    timeout: 240_000,
    expect: { timeout: 20_000 },
    use: {
        baseURL: "http://localhost:3100",
        channel: "chromium",
        trace: "retain-on-failure",
        screenshot: "only-on-failure",
        viewport: { width: 1440, height: 1000 },
    },
    webServer: {
        command: "npx next dev -H 127.0.0.1 -p 3100",
        url: "http://localhost:3100/admin-login",
        reuseExistingServer: true,
        timeout: 120_000,
    },
});
