# Alcovia onboarding engine

Takes a student from "paid" (or "trial granted") to "actively using the app" with no human chasing.
The build spec is in [docs/SPEC.md](docs/SPEC.md). Full run instructions land with the last commit.

## Assumptions

- Next.js `cacheComponents` is turned off. Every page is a client component that reads through tRPC, so there is nothing to cache.
- Prisma is pinned to v6, which keeps the classic `schema.prisma` + `DATABASE_URL` setup with no driver adapter.
