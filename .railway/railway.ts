import { defineRailway, postgres, project, service } from "railway/iac";

export default defineRailway(() => {
  const Postgres = postgres("Postgres", { region: "iad", volume: { alerts: { usage: { "100": {}, "80": {}, "95": {} } }, allowOnlineResize: true, region: "iad", sizeMB: 500 } });
  Postgres.deploy = { multiRegionConfig: { iad: { numReplicas: 1 } } };
  Postgres.networking = { privateNetworkEndpoint: "postgres" };
  // The worker: calls tick() every 5 seconds. Same code as web, different start command.
  const worker = service("worker", {
    start: "npm run worker",
    build: { buildEnvironment: "V3", builder: "RAILPACK" },
    replicas: { "iad": 1 },
  });
  // The app: bring the database up to date, seed it (safe to repeat), then serve.
  const web = service("web", {
    start: "npm run db:migrate && npm run db:seed && npm start",
    build: { buildEnvironment: "V3", builder: "RAILPACK" },
    replicas: { "iad": 1 },
  });

  return project("alcovia-onboarding", {
    variables: { managed: false },
    resources: [worker, Postgres, web],
  });
});
