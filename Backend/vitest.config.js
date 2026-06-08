import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./test/setup.js"],
    include: ["test/**/*.test.js"],
    exclude: ["test/real-api/**"],
    globals: true,
    // Avoid many parallel in-memory Mongo instances (each test file runs setup); keeps ports and CPU predictable.
    maxWorkers: 1,
    hookTimeout: 120_000,
    coverage: {
      provider: "v8",
      // lcov is consumed by SonarCloud (sonar.javascript.lcov.reportPaths).
      reporter: ["text", "html", "lcov"],
      reportsDirectory: "./coverage",
      include: [
        "src/models/**/*.js",
        "src/middleware/**/*.js",
        "src/utils/parseFlexibleNumber.js",
        "src/utils/sanitizeHtmlSafe.js",
        "src/utils/mongoQuerySafe.js",
        "src/utils/isoplusApiPathSafe.js",
        "src/utils/logInjectionSafe.js",
        "src/utils/helpers.js",
        "src/utils/itemsPagination.js",
        "src/utils/businessProfileValidation.js",
        "src/utils/itemsMonthlyStatementServiceSort.js",
        "src/utils/exportOptimizedSaHProcessedFilters.js",
        "src/utils/dynamicLinking.js",
        "src/utils/postMessagePopupHtml.js",
        "src/utils/auditLogger.js",
        "src/services/webhookService.js",
        "src/services/sync/validator.js",
        "src/routes/heathcheck.js",
        "src/routes/pdfLink.js",
        "src/routes/audittrail.js",
        "src/routes/isoplusWebhook.js",
      ],
      exclude: ["**/*.test.js"],
    },
  },
});
