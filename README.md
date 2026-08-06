# Prisma ORM Learning Guide

> A complete, first-principles guide to Prisma ORM — taught entirely through **this** codebase.
> Every example below is real code from this repository, not from the Prisma docs.

**Stack of this project:** Node.js · TypeScript 7 (ESM) · Express 5 · Prisma ORM 7 · MySQL/MariaDB · Zod · bcrypt

---

## Table of Contents

| #  | Section | What you learn |
|----|---------|----------------|
| 1  | [Introduction](#1-introduction) | What an ORM is and why Prisma |
| 2  | [Project Architecture](#2-project-architecture) | Where Prisma sits in the layers |
| 3  | [Installing Prisma](#3-installing-prisma) | `prisma` vs `@prisma/client` vs the driver adapter |
| 4  | [Prisma Configuration](#4-prisma-configuration) | `prisma.config.ts`, line by line |
| 5  | [schema.prisma](#5-schemaprisma) | Generator, datasource, models, enums, attributes |
| 6  | [Prisma Client](#6-prisma-client) | What gets generated, and the singleton |
| 7  | [Migrations](#7-migrations) | Every migrate command + this repo's SQL |
| 8  | [CRUD Operations](#8-crud-operations) | Queries + the SQL they emit |
| 9  | [Type Safety](#9-type-safety) | Generated types and why they matter |
| 10 | [Authentication Flow](#10-authentication-flow) | Repository → Service → Controller |
| 11 | [Error Handling](#11-error-handling) | Prisma error codes, done properly |
| 12 | [Best Practices](#12-best-practices) | Patterns this repo follows (and should) |
| 13 | [Performance](#13-performance) | `select`, pagination, indexes, N+1 |
| 14 | [Security](#14-security) | Hashing, leaking fields, SQL injection |
| 15 | [Common Mistakes](#15-common-mistakes) | Including real bugs in this repo |
| 16 | [Commands Cheat Sheet](#16-commands-cheat-sheet) | Every CLI command you need |
| 17 | [Learning Roadmap](#17-learning-roadmap) | The order to learn things in |

---

## Project File Map

```
prisma/
├── prisma/
│   ├── schema.prisma                     ← the single source of truth for your data model
│   ├── migrations/
│   │   ├── migration_lock.toml           ← records the provider (mysql)
│   │   ├── 20260806155027_init/migration.sql
│   │   └── 20260806162451_init/migration.sql
│   └──
├── prisma.config.ts                      ← Prisma 7 config: schema path, migrations path, datasource URL
├── src/
│   ├── server.ts                         ← boots the HTTP listener
│   ├── app.ts                            ← Express app + middleware + route mounting
│   ├── config/env.ts                     ← centralised env reader (currently unused)
│   ├── prisma/prisma.ts                  ← ★ the PrismaClient singleton
│   ├── generated/prisma/                 ← ★ generated client (gitignored, never edit)
│   │   ├── client.ts                     ← main entry: PrismaClient, User, Prisma namespace
│   │   ├── models/User.ts                ← UserCreateInput, UserWhereInput, UserSelect, …
│   │   ├── enums.ts                      ← the Role enum
│   │   └── internal/                     ← runtime plumbing
│   ├── modules/auth/
│   │   ├── auth.routes.ts                ← HTTP routes
│   │   ├── auth.controller.ts            ← HTTP in/out
│   │   ├── auth.service.ts               ← business rules
│   │   ├── auth.repository.ts            ← ★ the ONLY file that talks to Prisma
│   │   ├── auth.validation.ts            ← Zod schemas
│   │   └── auth.types.ts                 ← hand-written input interfaces
│   ├── middlewares/                      ← auth / error / validate (currently empty stubs)
│   └── utils/                            ← password, jwt, http-error, response
├── tsconfig.json
└── package.json
```

★ = the three files that matter most for understanding Prisma here.

---

# 1. Introduction

## 1.1 What is an ORM?

**ORM** = *Object–Relational Mapper*.

A relational database (MySQL here) stores **rows in tables**. Your program works with **objects**. An ORM is the translator between the two.

Without an ORM you write this:

```ts
const [rows] = await connection.query(
  "SELECT id, name, email FROM User WHERE email = ?",
  [email]
);
const user = rows[0]; // type: any — TypeScript has no idea what's inside
```

With Prisma, this project writes this instead — [src/modules/auth/auth.repository.ts:7-13](src/modules/auth/auth.repository.ts#L7-L13):

```ts
async findUserByEmail(email: string): Promise<User | null> {
  return prisma.user.findUnique({
    where: { email: email }
  });
}
```

Three things happened for free:

1. The SQL was written for you.
2. The result is typed as `User | null` — a real TypeScript type derived from your schema.
3. `email` was passed as a **bound parameter**, not string-concatenated, so SQL injection is structurally impossible.

## 1.2 Why Prisma instead of raw SQL?

Prisma is not a "classic" ORM like TypeORM or Sequelize. Those use **classes with decorators** as the schema. Prisma uses a **declarative schema file** ([prisma/schema.prisma](prisma/schema.prisma)) and *generates* a client from it.

That difference is the whole point: because the schema is data, not code, Prisma can generate:

- a fully typed client,
- SQL migrations,
- a database GUI (Studio),
- and keep all three in sync.

| Approach | Type safety | Migrations | Learning curve | Escape hatch |
|----------|-------------|------------|----------------|--------------|
| Raw SQL (`mysql2`) | ❌ none — everything is `any` | manual `.sql` files | low | n/a, you're already there |
| Query builder (Knex) | partial | manual | medium | easy |
| Classic ORM (TypeORM) | partial, decorators drift from DB | auto but leaky | high | medium |
| **Prisma** | ✅ full, generated from schema | ✅ generated SQL you can read + edit | low | `$queryRaw` |

## 1.3 Benefits

- **End-to-end type safety.** Rename `password` → `passwordHash` in the schema, regenerate, and `tsc` immediately points at [auth.repository.ts:20](src/modules/auth/auth.repository.ts#L20) and [auth.controller.ts:22](src/modules/auth/auth.controller.ts#L22). The compiler becomes your refactoring tool.
- **Autocomplete that knows your database.** `prisma.user.` lists exactly the eight fields in the `User` model.
- **Readable, reviewable migrations.** [prisma/migrations/20260806162451_init/migration.sql](prisma/migrations/20260806162451_init/migration.sql) is plain SQL. You can read it in a PR.
- **One mental model** for MySQL, PostgreSQL, SQLite, SQL Server.
- **Injection-safe by construction** — see [§14.3](#143-sql-injection-prevention).

## 1.4 Drawbacks — be honest about these

- **A build step.** Change the schema → you *must* run `prisma generate`, or your types are stale and lie to you.
- **Weaker at exotic SQL.** Window functions, CTEs, recursive queries, `GROUP BY` with `HAVING` on computed columns — you drop to `$queryRaw`.
- **The generated client is large.** This project's [src/generated/prisma/](src/generated/prisma/) is thousands of lines for a *single* model. That's why it is gitignored ([.gitignore:5](.gitignore#L5)).
- **Extra abstraction to debug.** When a query is slow you must first find out what SQL Prisma actually sent. (This project turns on query logging for exactly that reason — [prisma.ts:14](src/prisma/prisma.ts#L14).)
- **Prisma 7 requires a driver adapter.** More setup than v6. See [§3.3](#33-prismaadapter-mariadb--the-driver-adapter).

## 1.5 How Prisma works internally

```
┌──────────────────────────────────────────────────────────────┐
│  DESIGN TIME  (you run CLI commands)                         │
│                                                              │
│   prisma/schema.prisma                                       │
│        │                                                     │
│        ├── prisma generate ──► src/generated/prisma/*.ts     │
│        │                        (types + client class)       │
│        │                                                     │
│        └── prisma migrate dev ─► prisma/migrations/*.sql     │
│                                  └─► applied to MySQL        │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│  RUN TIME  (your Express server)                             │
│                                                              │
│   auth.repository.ts                                         │
│        │  prisma.user.findUnique({ where: { email } })       │
│        ▼                                                     │
│   PrismaClient  (src/generated/prisma/client.ts)             │
│        │  validates the arguments against the schema         │
│        ▼                                                     │
│   @prisma/client/runtime  — the query compiler               │
│        │  builds:  SELECT ... FROM `User` WHERE `email` = ?  │
│        │  params:  ["a@b.com"]                               │
│        ▼                                                     │
│   PrismaMariaDb adapter  (@prisma/adapter-mariadb)           │
│        │  a real MariaDB/MySQL connection pool               │
│        ▼                                                     │
│   MySQL                                                      │
│        │  rows                                               │
│        ▼                                                     │
│   deserialiser — maps DATETIME(3) → JS Date, ENUM → Role     │
│        ▼                                                     │
│   User | null                                                │
└──────────────────────────────────────────────────────────────┘
```

**Key insight:** Prisma Client is *not* a thin wrapper. It compiles your JavaScript object into a query plan, then hands parameterised SQL to a driver. In Prisma 7 that driver is supplied by **you**, via a driver adapter — which is why [package.json:26](package.json#L26) lists `@prisma/adapter-mariadb`.

> **📝 Historical note.** Prisma ≤ 5 shipped a Rust binary (the "query engine") that your Node process spawned. Prisma 6 made it optional; **Prisma 7 removed it** — the query compiler is now WASM/TypeScript and the actual connection is a normal Node database driver. This is why v7 setup looks different from every tutorial written before 2025.

---

# 2. Project Architecture

## 2.1 The request flow

```
                    HTTP POST /api/auth/register
                                │
                                ▼
┌───────────────────────────────────────────────────────────────┐
│ 1. app.ts                    helmet → cors → json → cookies   │
│                              app.use("/api/auth", authRouter) │
└───────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌───────────────────────────────────────────────────────────────┐
│ 2. auth.routes.ts            POST /register → registerUser    │
└───────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌───────────────────────────────────────────────────────────────┐
│ 3. VALIDATION  auth.validation.ts (Zod)                       │
│    registerUserSchema.safeParse(req.body)                     │
│    → unknown JSON becomes a trusted, typed object             │
└───────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌───────────────────────────────────────────────────────────────┐
│ 4. CONTROLLER  auth.controller.ts                             │
│    reads req, picks status codes, strips `password`, sends res│
│    ✗ knows nothing about SQL                                  │
└───────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌───────────────────────────────────────────────────────────────┐
│ 5. SERVICE  auth.service.ts                                   │
│    "email must be unique" · "hash before storing"             │
│    throws HttpError(409) / HttpError(404) / HttpError(401)    │
│    ✗ knows nothing about req/res                              │
└───────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌───────────────────────────────────────────────────────────────┐
│ 6. REPOSITORY  auth.repository.ts   ★ the Prisma boundary     │
│    findUserByEmail() · createUser()                           │
│    ✗ no business rules, no hashing, no HTTP                   │
└───────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌───────────────────────────────────────────────────────────────┐
│ 7. PRISMA CLIENT  src/prisma/prisma.ts (singleton)            │
│    + PrismaMariaDb adapter (connection pool)                  │
└───────────────────────────────────────────────────────────────┘
                                │
                                ▼
                             MySQL
```

## 2.2 What each layer is responsible for

| Layer | File | May import | Must never |
|-------|------|-----------|------------|
| **Route** | [auth.routes.ts](src/modules/auth/auth.routes.ts) | controllers, middleware | contain logic |
| **Validation** | [auth.validation.ts](src/modules/auth/auth.validation.ts) | `zod` | touch the DB |
| **Controller** | [auth.controller.ts](src/modules/auth/auth.controller.ts) | services, validation | import `prisma` |
| **Service** | [auth.service.ts](src/modules/auth/auth.service.ts) | repositories, utils | import `Request`/`Response` |
| **Repository** | [auth.repository.ts](src/modules/auth/auth.repository.ts) | `prisma`, generated types | hash, throw HTTP errors |
| **Client** | [src/prisma/prisma.ts](src/prisma/prisma.ts) | adapter, generated client | be instantiated twice |

### Why this separation? Four concrete payoffs

1. **Swapping the database touches one folder.** Move MySQL → PostgreSQL and only [prisma.ts](src/prisma/prisma.ts), [schema.prisma](prisma/schema.prisma) and the repository change. Services and controllers don't notice.
2. **Services are unit-testable.** `AuthService.registerUserService` depends on `AuthRepository`, which you can stub. No database needed to test "duplicate email must throw 409".
3. **Queries stop being duplicated.** `findUserByEmail` exists once. Without a repository, the same `findUnique` would be copy-pasted into register, login, forgot-password, and profile — and the day you add `select` to hide the password, you'd have to find all four.
4. **Reviews get easier.** "Does this PR touch the database?" → look at the repository diff.

> **⚠️ Current state of this repo.** [src/middlewares/](src/middlewares/) contains `auth.middleware.ts`, `error.middleware.ts`, and `validate.middleware.ts` — all **empty**. Validation and error handling are therefore inlined in the controller ([auth.controller.ts:10-20](src/modules/auth/auth.controller.ts#L10-L20)). That works, but it duplicates the same 10 lines in every handler. [§12.9](#129-move-validation-and-errors-into-middleware) shows the fix.

---

# 3. Installing Prisma

```bash
npm install prisma @prisma/client @prisma/adapter-mariadb
npx prisma init --datasource-provider mysql
```

This project already has all three ([package.json:26-36](package.json#L26-L36)).

## 3.1 `prisma` — the CLI (design time)

The **toolbox**. It contains `prisma generate`, `prisma migrate`, `prisma studio`, `prisma db pull`, and the schema parser.

- Runs **only on your machine / in CI**.
- Never imported by application code.
- Reads [prisma.config.ts](prisma.config.ts) and [prisma/schema.prisma](prisma/schema.prisma).

> **📝 Placement note.** Conventionally `prisma` is a **devDependency**, because production only runs already-generated code. This project has it in `dependencies` ([package.json:36](package.json#L36)). That is not wrong — it's what you want if your deploy pipeline runs `prisma migrate deploy` on the production host — it just ships a few extra MB. If you migrate from CI instead, move it to `devDependencies`.

## 3.2 `@prisma/client` — the runtime (run time)

The **engine your app actually uses**. It provides `@prisma/client/runtime/client`, which the generated code imports at [src/generated/prisma/client.ts:18](src/generated/prisma/client.ts#L18):

```ts
import * as runtime from "@prisma/client/runtime/client"
```

- Always a **dependency**, never a devDependency.
- Contains the query compiler, the serialiser/deserialiser, and error classes.
- Contains **no knowledge of your schema** — that comes from the generated files.

### The difference, in one table

| | `prisma` | `@prisma/client` |
|---|---|---|
| Role | CLI / code generator | runtime library |
| When it runs | `npm run` scripts, CI | every HTTP request |
| Dependency type | dev (usually) | production (always) |
| Knows your models? | yes, by parsing the schema | no — the generated code supplies them |
| In this repo | drives `migrate` + `generate` | powers [prisma.ts](src/prisma/prisma.ts) |

**Why both are needed:** `prisma` *writes* [src/generated/prisma/](src/generated/prisma/); `@prisma/client` is what that generated code *runs on*. Delete the CLI and you can't regenerate after a schema change. Delete the runtime and the generated code has no engine to import. They are two halves of one system.

## 3.3 `@prisma/adapter-mariadb` — the driver adapter

**New and mandatory in Prisma 7.** The adapter is the real database driver.

[src/prisma/prisma.ts:10-15](src/prisma/prisma.ts#L10-L15):

```ts
const adapter = new PrismaMariaDb(databaseUrl);

const prisma = new PrismaClient({
  adapter,
  log: ["query", "info", "warn", "error"],
});
```

- `PrismaMariaDb` wraps the `mariadb` Node driver, including its **connection pool**.
- It speaks the MySQL wire protocol, so it serves both MySQL and MariaDB — which is why `provider = "mysql"` in the schema pairs correctly with a MariaDB adapter.
- Adapter choice must match the provider family: `@prisma/adapter-pg` for PostgreSQL, `@prisma/adapter-better-sqlite3` for SQLite, `@prisma/adapter-mssql` for SQL Server.

> **⚠️ Forgetting the adapter** produces a startup error like `PrismaClientConstructorValidationError: A driver adapter is required`. There is no default driver in v7.

---

# 4. Prisma Configuration

[prisma.config.ts](prisma.config.ts) — the whole file:

```ts
import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env.DATABASE_URL!,
  },
});
```

## 4.1 Every property explained

| Line | Property | Meaning | Why it's here |
|------|----------|---------|---------------|
| 1 | `import "dotenv/config"` | side-effect import that loads `.env` into `process.env` | **Prisma 7 no longer reads `.env` automatically.** Remove this line and `process.env.DATABASE_URL` is `undefined` when the CLI runs. |
| 2 | `defineConfig` | typed config helper from `prisma/config` | gives autocomplete + compile-time checking of this file |
| 5 | `schema` | path to the schema file | explicit beats convention; also lets you move to a folder of `.prisma` files later |
| 6-8 | `migrations.path` | where migration folders live | matches [prisma/migrations/](prisma/migrations/); keeps generated SQL beside the schema |
| 9-11 | `datasource.url` | the live connection string | **this is the Prisma 7 change** — see below |

### About that `!`

```ts
url: process.env.DATABASE_URL!,
```

The `!` is a TypeScript **non-null assertion**: "trust me, this is defined." It silences the compiler but does **nothing at runtime**. If `.env` is missing you get a confusing driver-level error instead of a clear one.

A more defensive version:

```ts
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set — copy .env.example to .env");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url },
});
```

Note that [src/prisma/prisma.ts:5-8](src/prisma/prisma.ts#L5-L8) **already does this correctly** for the runtime path:

```ts
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is not set");
}
```

Making the two files consistent is a good first exercise.

## 4.2 Why Prisma 7 moved the datasource URL out of the schema

In Prisma ≤ 6 you wrote:

```prisma
datasource db {
  provider = "mysql"
  url      = env("DATABASE_URL")   // ← v6 style, gone in v7
}
```

In this project the block is now bare — [prisma/schema.prisma:11-14](prisma/schema.prisma#L11-L14):

```prisma
datasource db {
  provider = "mysql"

}
```

Four reasons for the move:

1. **`.prisma` is not a programming language.** `env()` was a mini-language bolted onto a schema DSL. It couldn't fall back, branch on `NODE_ENV`, decrypt a secret, or call a secrets manager. `prisma.config.ts` is real TypeScript, so all of that is now just code.
2. **One place to look.** Previously the URL lived in the schema for the CLI *and* was re-read by the client at runtime, through different code paths. Now the CLI reads `prisma.config.ts` and the app reads its own adapter construction — each explicit.
3. **Driver adapters made it necessary.** In v7 the *adapter* owns the connection, and adapters take driver-specific options (pool size, SSL certs, socket paths) that a `.prisma` string could never express.
4. **Environment loading is now explicit.** `import "dotenv/config"` at the top of the config file means you can see exactly how env vars arrive — no magic.

> **💡 Trade-off worth naming.** The URL now appears in two places in this repo: [prisma.config.ts:10](prisma.config.ts#L10) for the CLI, and [prisma.ts:5](src/prisma/prisma.ts#L5) for the app. Both read the *same* `DATABASE_URL` variable, so they can't drift — but only because the variable name is the single source of truth. Never hardcode a URL in either file.

## 4.3 Environment variables

The only variable this project actually requires is `DATABASE_URL` (that is all `.env` currently contains). [src/config/env.ts](src/config/env.ts) anticipates more:

```ts
const env = {
  PORT: process.env.PORT || 3000,
  DATABASE_URL: process.env.DATABASE_URL || "",
  JWT_SECRET: process.env.JWT_SECRET || "your_jwt_secret",
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || "1h",
  REFRESH_SECRET: process.env.REFRESH_SECRET || "your_refresh_secret",
  REFRESH_EXPIRES_IN: process.env.REFRESH_EXPIRES_IN || "7d",
};
```

Create a `.env.example` (this repo has none yet) so new developers know what to set:

```dotenv
# .env.example — commit this file. Never commit .env itself.
DATABASE_URL="mysql://USER:PASSWORD@localhost:3306/DATABASE"
PORT=3000
JWT_SECRET=
JWT_EXPIRES_IN=15m
REFRESH_SECRET=
REFRESH_EXPIRES_IN=7d
```

### Anatomy of a MySQL connection string

```
mysql://root:secret@localhost:3306/prisma_db?connection_limit=10&pool_timeout=20
└─┬─┘   └┬─┘ └─┬──┘ └───┬───┘ └┬─┘ └───┬───┘ └──────────┬──────────────────────┘
provider user password  host  port  database        pool options
```

> **🔒 Two rules.** (1) `.env` is gitignored ([.gitignore:3](.gitignore#L3)) — keep it that way. (2) Those `|| "your_jwt_secret"` fallbacks in `env.ts` are a security bug waiting to ship. Secrets must **fail loudly** when missing, never default. See [§14.5](#145-environment-variables).

---

# 5. schema.prisma

The complete schema — [prisma/schema.prisma](prisma/schema.prisma):

```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "mysql"

}

enum Role {
  USER
  ADMIN
}

model User {
  id         Int      @id @default(autoincrement())
  name       String
  email      String   @unique
  password   String
  role       Role     @default(USER)
  isVerified Boolean  @default(false)
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
}
```

This one file drives **three** outputs: the TypeScript types, the SQL migrations, and the runtime query validation.

## 5.1 `generator` — what code to produce

```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}
```

| Property | Value here | Explanation |
|----------|-----------|-------------|
| `provider` | `"prisma-client"` | The **modern, ESM-native TypeScript generator** introduced for Prisma 7. It emits real `.ts` files you can read. |
| `output` | `"../src/generated/prisma"` | Relative **to the schema file**, so `prisma/` + `../src/generated/prisma` = [src/generated/prisma/](src/generated/prisma/). Required for this provider. |

> **📝 `prisma-client` vs the old `prisma-client-js`.** Every pre-2025 tutorial says `provider = "prisma-client-js"`, which wrote compiled JS into `node_modules/.prisma/client` and was imported as `from "@prisma/client"`. The new `prisma-client` generator writes plain TypeScript into *your* source tree — which is why this project imports from a **relative path**:
>
> ```ts
> import { PrismaClient } from "../generated/prisma/client.js";   // prisma.ts:3
> ```
>
> Advantages: it works with ESM and bundlers without hacks, it respects your `tsconfig.json`, and you can actually open the generated code and read it.

### Why the generated folder is gitignored

[.gitignore:5](.gitignore#L5) contains `/src/generated/prisma`. Correct, because:

- It is **derived** — fully reproducible from `schema.prisma` + `prisma generate`.
- It is **large** — thousands of lines for one model.
- Committing it invites merge conflicts in a file nobody edits.

**The consequence you must not forget:** a fresh clone has no client. `npm install` alone will not build. The onboarding sequence is:

```bash
npm install
npx prisma generate     # ← without this, every import from src/generated/prisma fails
npm run dev
```

> **💡 Automate it.** Add `"postinstall": "prisma generate"` to [package.json](package.json) scripts so `npm install` always leaves the repo in a buildable state. Also add it to `"build"`: `"build": "prisma generate && tsc"`.

## 5.2 `datasource` — where the data lives

```prisma
datasource db {
  provider = "mysql"

}
```

- `db` is the block's name. It is arbitrary; nothing else in this project references it.
- `provider = "mysql"` tells Prisma which **SQL dialect** to emit. It is why the migration says `` AUTO_INCREMENT `` and `` VARCHAR(191) `` rather than PostgreSQL's `SERIAL` / `TEXT`.
- `url` is **absent by design** — it now lives in [prisma.config.ts](prisma.config.ts). See [§4.2](#42-why-prisma-7-moved-the-datasource-url-out-of-the-schema).

The provider is also pinned in [prisma/migrations/migration_lock.toml](prisma/migrations/migration_lock.toml):

```toml
provider = "mysql"
```

That file exists to stop you silently switching providers with existing migrations — MySQL SQL will not run on PostgreSQL. **Commit it; never hand-edit it.**

## 5.3 `enum` — a closed set of values

```prisma
enum Role {
  USER
  ADMIN
}
```

Used at [schema.prisma:28](prisma/schema.prisma#L28): `role Role @default(USER)`.

Three layers enforce it simultaneously:

**In MySQL** — [migration 20260806162451](prisma/migrations/20260806162451_init/migration.sql#L12):
```sql
ADD COLUMN `role` ENUM('USER', 'ADMIN') NOT NULL DEFAULT 'USER'
```

**In TypeScript** — [src/generated/prisma/enums.ts:12-17](src/generated/prisma/enums.ts#L12-L17):
```ts
export const Role = {
  USER: 'USER',
  ADMIN: 'ADMIN'
} as const

export type Role = (typeof Role)[keyof typeof Role]
```

**In the client** — `prisma.user.create({ data: { role: "SUPERADMIN" } })` is a compile error.

> **💡 Why `as const` + a union type instead of a TS `enum`?** A native TypeScript `enum` emits a runtime object and doesn't survive `isolatedModules` cleanly — and this project has `"isolatedModules": true` ([tsconfig.json:35](tsconfig.json#L35)). The const-object pattern is erasable, tree-shakeable, and gives you both a value (`Role.ADMIN`) and a type (`Role`) under one name.

> **⚠️ Enums are a schema change, not a data change.** Adding `MODERATOR` requires a migration that runs `ALTER TABLE … MODIFY COLUMN`. On a large MySQL table that can lock. If your roles change often, use a `Role` **table** with a foreign key instead of an enum.

## 5.4 `model` — one model = one table

```prisma
model User {
  id         Int      @id @default(autoincrement())
  name       String
  email      String   @unique
  password   String
  role       Role     @default(USER)
  isVerified Boolean  @default(false)
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
}
```

Field syntax is always:

```
<name>   <Type>   <modifier?>   <@attributes…>
 email    String                 @unique
```

### Scalar types → MySQL columns

| Prisma type | MySQL column (from the migration) | TypeScript |
|-------------|-----------------------------------|------------|
| `Int` | `INTEGER` | `number` |
| `String` | `VARCHAR(191)` | `string` |
| `Boolean` | `BOOLEAN` (`TINYINT(1)`) | `boolean` |
| `DateTime` | `DATETIME(3)` | `Date` |
| `Role` (enum) | `ENUM('USER','ADMIN')` | `Role` |
| `BigInt` | `BIGINT` | `bigint` |
| `Float` | `DOUBLE` | `number` |
| `Decimal` | `DECIMAL(65,30)` | `Decimal` |
| `Json` | `JSON` | `Prisma.JsonValue` |
| `Bytes` | `LONGBLOB` | `Uint8Array` |

> **📝 Why `VARCHAR(191)`?** A MySQL index key is limited to 767 bytes on older `utf8mb4` setups; 191 × 4 bytes = 764. Prisma defaults to 191 so that any `String` field can carry `@unique` without error. Since `email` is unique here, this default is doing real work. For longer text use `@db.Text` (but note: `TEXT` columns can't be fully indexed).

### Field modifiers

| Modifier | Meaning | Column | Present in this schema? |
|----------|---------|--------|-------------------------|
| *(none)* | required | `NOT NULL` | ✅ all 8 fields |
| `?` | optional/nullable | `NULL` | ❌ |
| `[]` | list (relations, or scalar list on Postgres) | — | ❌ |

**Everything in this `User` model is required.** That is a deliberate, good default: a nullable column is a permanent question ("is `NULL` here a bug or a state?") that every future query has to answer. Add `?` only when absent genuinely differs from empty.

### Attributes reference

Field attributes use one `@`; block attributes use `@@`.

| Attribute | In this schema | What it does |
|-----------|----------------|--------------|
| `@id` | `id Int @id` | primary key → `PRIMARY KEY (\`id\`)` |
| `@default(autoincrement())` | `id` | → `AUTO_INCREMENT`; MySQL assigns the value |
| `@unique` | `email String @unique` | → `UNIQUE INDEX \`User_email_key\`(\`email\`)`; also makes the field usable in `findUnique` |
| `@default(USER)` | `role` | → `DEFAULT 'USER'`; applied by MySQL when omitted |
| `@default(false)` | `isVerified` | → `DEFAULT false` |
| `@default(now())` | `createdAt` | → `DEFAULT CURRENT_TIMESTAMP(3)`; set by **MySQL** on insert |
| `@updatedAt` | `updatedAt` | ⚠️ set by **Prisma**, not MySQL — see below |
| `@map("col")` | not used | rename the DB column while keeping the TS name |
| `@@map("table")` | not used | rename the table |
| `@@index([a, b])` | not used | non-unique composite index |
| `@@unique([a, b])` | not used | composite uniqueness |
| `@@id([a, b])` | not used | composite primary key |
| `@db.VarChar(255)` | not used | override the native column type |

### `@default(now())` vs `@updatedAt` — the difference that bites people

Look at what the migration actually generated ([20260806162451_init/migration.sql:10-13](prisma/migrations/20260806162451_init/migration.sql#L10-L13)):

```sql
ADD COLUMN `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
ADD COLUMN `updatedAt` DATETIME(3) NOT NULL;
```

`createdAt` has a **database default**. `updatedAt` has **none** — no `ON UPDATE CURRENT_TIMESTAMP`.

**`@updatedAt` is implemented in the Prisma Client, not in MySQL.** Prisma injects `NOW()` into every `UPDATE` it issues.

The consequence:

| How the row is changed | Does `updatedAt` refresh? |
|------------------------|---------------------------|
| `prisma.user.update(...)` | ✅ yes |
| `prisma.user.updateMany(...)` | ✅ yes |
| A raw `UPDATE` in MySQL Workbench | ❌ **no** |
| `prisma.$executeRaw\`UPDATE User …\`` | ❌ **no** |

If audit-accurate timestamps matter, add a real database trigger too — or route every write through Prisma. Don't half-do it.

### Reading the two migrations as a story

The migration history in this repo is a nice worked example of schema evolution.

**Migration 1** ([20260806155027_init](prisma/migrations/20260806155027_init/migration.sql)) — the first schema had four columns and a snake_case timestamp:

```sql
CREATE TABLE `User` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `password` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `User_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

**Migration 2** ([20260806162451_init](prisma/migrations/20260806162451_init/migration.sql)) — `role`, `isVerified` and `updatedAt` were added, and `created_at` was renamed to `createdAt`:

```sql
/*
  Warnings:

  - You are about to drop the column `created_at` on the `user` table. All the data in the column will be lost.
  - Added the required column `updatedAt` to the `User` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE `user` DROP COLUMN `created_at`,
    ADD COLUMN `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `isVerified` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `role` ENUM('USER', 'ADMIN') NOT NULL DEFAULT 'USER',
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL;
```

**Three lessons are sitting in that generated warning block:**

1. **Prisma cannot detect a rename.** Dropping `created_at` and adding `createdAt` looks identical, to a diffing tool, to "delete data, add empty column." On a dev database that's fine. On production it silently destroys every creation timestamp. The fix is to **edit the generated SQL by hand** before applying it:
   ```sql
   ALTER TABLE `user` CHANGE COLUMN `created_at` `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);
   ```
   Migration files are ordinary SQL. You are allowed — and sometimes required — to edit them before they run.

2. **Adding a `NOT NULL` column with no default fails on a non-empty table.** That's exactly what `updatedAt` is. The safe production pattern is three steps: add the column as nullable → backfill it → make it `NOT NULL`.

3. **Name your migrations.** Both folders here are called `_init`, which makes the history unreadable. `20260806162451_add_role_and_timestamps` would have told the whole story. Use `--name`:
   ```bash
   npx prisma migrate dev --name add_role_and_timestamps
   ```

## 5.5 Things this schema doesn't have yet (and how you'd add them)

```prisma
model User {
  id         Int      @id @default(autoincrement())
  name       String
  email      String   @unique
  password   String
  role       Role     @default(USER)
  isVerified Boolean  @default(false)
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt

  posts      Post[]                     // ← 1-to-many: no column, just a "virtual" field

  @@index([createdAt])                  // ← speeds up ORDER BY createdAt
  @@map("users")                        // ← table named `users`, model still `User`
}

model Post {
  id       Int    @id @default(autoincrement())
  title    String
  authorId Int                          // ← the actual foreign-key column
  author   User   @relation(fields: [authorId], references: [id], onDelete: Cascade)

  @@index([authorId])
}
```

Key points: the `posts Post[]` side creates **no column** — it exists only so Prisma can generate `include: { posts: true }`. The `@relation` side owns the real `authorId` column and the `FOREIGN KEY` constraint. `onDelete: Cascade` tells MySQL to delete a user's posts with the user.

---

# 6. Prisma Client

## 6.1 What `prisma generate` produces

Running `npx prisma generate` writes [src/generated/prisma/](src/generated/prisma/):

| File | Contains | Import it? |
|------|----------|-----------|
| [client.ts](src/generated/prisma/client.ts) | `PrismaClient`, `User`, the `Prisma` namespace | ✅ **your main import** |
| [models/User.ts](src/generated/prisma/models/User.ts) | `UserCreateInput`, `UserWhereInput`, `UserSelect`, aggregates… | ✅ for types |
| [enums.ts](src/generated/prisma/enums.ts) | the `Role` const + type | ✅ |
| [models.ts](src/generated/prisma/models.ts) | barrel re-export of all models | ✅ |
| [commonInputTypes.ts](src/generated/prisma/commonInputTypes.ts) | `StringFilter`, `DateTimeFilter`, `SortOrder`… | ✅ occasionally |
| [browser.ts](src/generated/prisma/browser.ts) | client-safe types only (no Node APIs) | for frontend type sharing |
| [internal/class.ts](src/generated/prisma/internal/class.ts) | builds the real `PrismaClient` class | ❌ internal |
| [internal/prismaNamespace.ts](src/generated/prisma/internal/prismaNamespace.ts) | the whole `Prisma.*` namespace | ❌ via `client.ts` |

Every file opens with:

```ts
/* !!! This is code generated by Prisma. Do not edit directly. !!! */
```

Take that literally. The next `prisma generate` overwrites everything.

### How `client.ts` exposes the model

[src/generated/prisma/client.ts:40-48](src/generated/prisma/client.ts#L40-L48):

```ts
export const PrismaClient = $Class.getPrismaClientClass()
export type PrismaClient<...> = $Class.PrismaClient<...>
export { Prisma }

/**
 * Model User
 */
export type User = Prisma.UserModel
```

Note the trick: `PrismaClient` is exported **twice** — once as a value (the class) and once as a type. That is why both of these work:

```ts
import { PrismaClient } from "../generated/prisma/client.js";   // the class — prisma.ts:3
import type { User } from "../../generated/prisma/client.js";   // the type — auth.repository.ts:2
```

## 6.2 How `PrismaClient` works

`prisma.user.findUnique(...)` is not a hand-written method. `getPrismaClientClass()` builds the class dynamically and attaches one **delegate** per model, derived from the schema. `model User` → `prisma.user`; a `model BlogPost` would become `prisma.blogPost` (camelCase).

Each call goes through: **argument validation → query compilation → adapter execution → deserialisation**. That last step is why `createdAt` arrives as a JavaScript `Date` and not the string MySQL sent.

## 6.3 The singleton — [src/prisma/prisma.ts](src/prisma/prisma.ts)

```ts
import "dotenv/config";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is not set");
}

const adapter = new PrismaMariaDb(databaseUrl);

const prisma = new PrismaClient({
  adapter,
  log: ["query", "info", "warn", "error"],
});

export default prisma;
```

Line by line:

| Line | Why it's there |
|------|----------------|
| 1 | loads `.env` before anything reads `process.env` — the server may be started without a loader |
| 2 | the MariaDB/MySQL driver adapter (mandatory in v7) |
| 3 | **relative import with a `.js` extension** — required by `"module": "NodeNext"` + `"type": "module"`. The file on disk is `.ts`; ESM resolution wants the *emitted* name. |
| 5-8 | **fail fast.** A clear error at boot beats a cryptic connection error on the first request. |
| 10 | constructs the connection pool |
| 12-15 | one client, with all four log levels on |
| 17 | a **module-level default export** — this is what makes it a singleton |

### Why only one instance may exist

**Each `new PrismaClient()` creates its own connection pool.** MySQL's `max_connections` defaults to ~151.

```
✅ ONE client                      ❌ A client per file
┌─────────────┐                   ┌──────┐┌──────┐┌──────┐┌──────┐
│ pool (~10)  │                   │ ~10  ││ ~10  ││ ~10  ││ ~10  │
└──────┬──────┘                   └──┬───┘└──┬───┘└──┬───┘└──┬───┘
       ▼                              ▼      ▼      ▼      ▼
     MySQL  10/151 used             MySQL  40/151 … then 151/151
                                    → ER_CON_COUNT_ERROR: Too many connections
```

**How ES modules give you this for free:** a module body executes **once per process**, and every later `import` receives the cached result. So although two files import it —

```ts
import prisma from "../../prisma/prisma.js";   // auth.repository.ts:1
```

— `new PrismaClient()` runs exactly once. The singleton is not a class or a `getInstance()`; it's just module semantics used correctly.

> **⚠️ The dev-server caveat this project has not handled yet.** `npm run dev` uses `tsx watch` ([package.json:10](package.json#L10)). On each file save, tsx reloads modules — re-running [prisma.ts](src/prisma/prisma.ts) and creating a **new pool**, while the old one may not be released. After 30 saves you can hit `Too many connections`.
>
> The standard fix is to cache on `globalThis`, which survives module reloads:
>
> ```ts
> const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };
>
> const prisma =
>   globalForPrisma.prisma ??
>   new PrismaClient({ adapter, log: ["query", "info", "warn", "error"] });
>
> if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
>
> export default prisma;
> ```
>
> The `NODE_ENV` guard keeps production clean — there is no hot reload there, and polluting the global scope in production has no upside.

### About that `log` array

```ts
log: ["query", "info", "warn", "error"]
```

| Level | Prints |
|-------|--------|
| `query` | **every SQL statement + its params + duration** |
| `info` | connection pool lifecycle |
| `warn` | deprecations, risky usage |
| `error` | failed queries |

`query` logging is the single best learning tool in this repo — run `npm run dev`, hit `/api/auth/register`, and watch the exact SQL scroll past. It is also how you catch N+1 problems ([§13.5](#135-the-n1-problem)).

> **⚠️ Turn `query` off in production.** It logs on every request (slow, noisy) and **the parameters are included** — meaning emails and other PII land in your logs. Make it conditional:
>
> ```ts
> log: process.env.NODE_ENV === "production"
>   ? ["warn", "error"]
>   : ["query", "info", "warn", "error"],
> ```

### Do you need `$disconnect()`?

For a long-running Express server: **no**. The pool should stay open for the process lifetime. Calling `$disconnect()` after each request destroys the entire benefit of pooling.

Do call it in short-lived scripts (seeds, cron jobs, tests), or the process hangs with an open pool. For graceful shutdown in [src/server.ts](src/server.ts):

```ts
process.on("SIGTERM", async () => {
  await prisma.$disconnect();
  process.exit(0);
});
```

---

# 7. Migrations

## 7.1 What a migration is

A migration is a **timestamped, immutable SQL file** describing one step of schema evolution. Together they form a replayable history: run all of them in order against an empty database and you get exactly the current schema.

```
prisma/migrations/
├── migration_lock.toml                    provider = "mysql"
├── 20260806155027_init/migration.sql      CREATE TABLE User (4 columns)
└── 20260806162451_init/migration.sql      ALTER TABLE: +role +isVerified +timestamps
        └──┬───┘└─┬──┘
      timestamp   name (from --name)
```

Prisma also creates a `_prisma_migrations` table **inside your database** recording which files have been applied, when, and a checksum of each. That checksum is why **you must never edit an already-applied migration** — the checksum won't match and Prisma will refuse to continue.

## 7.2 `prisma migrate dev` — the development workhorse

```bash
npx prisma migrate dev --name add_role_and_timestamps
```

What it does internally, in order:

```
1. Read prisma/schema.prisma and prisma.config.ts
2. Create a temporary "shadow database"
3. Replay every existing migration into the shadow DB
        → this is the true previous state
4. Diff (shadow DB) vs (schema.prisma)
5. Generate SQL for the difference
6. Write prisma/migrations/<timestamp>_<name>/migration.sql
7. Apply it to the real development database
8. Record it in _prisma_migrations
9. Run `prisma generate` automatically  ← types are refreshed for you
```

Step 2 is the part people don't know about. The **shadow database** is a throwaway database Prisma creates and drops. It exists so Prisma can compute the diff from a *known-correct* previous state rather than trusting your dev DB, which you may have poked at manually.

> **⚠️ Your MySQL user needs `CREATE DATABASE` permission** for the shadow database, or `migrate dev` fails with `P3014`. On managed MySQL, set `shadowDatabaseUrl` pointing to a second empty database.

**When step 4 finds a destructive change** — dropping a column, adding a required column to a populated table — Prisma prints the `Warnings:` block you can see at the top of [20260806162451_init/migration.sql](prisma/migrations/20260806162451_init/migration.sql#L1-L7) and asks for confirmation. Read those warnings. That block is Prisma telling you it is about to lose data.

**Development only.** `migrate dev` may reset your database. Never point it at production.

## 7.3 `prisma migrate deploy` — the production command

```bash
npx prisma migrate deploy
```

- Applies pending migrations **only**. Never generates, never diffs, never resets, never prompts.
- No shadow database needed.
- Safe and idempotent — running it twice is a no-op.

This is the command your CI/CD pipeline runs before starting `npm start`.

## 7.4 `prisma generate` — types only

```bash
npx prisma generate
```

Reads the schema, rewrites [src/generated/prisma/](src/generated/prisma/). **Touches no database.** Run it after every schema change (`migrate dev` does it for you), and after every fresh `git clone` — because the folder is gitignored.

## 7.5 `prisma db push` — prototyping, no history

```bash
npx prisma db push
```

Diffs the schema straight against the live database and applies the change **without writing a migration file**.

| | `migrate dev` | `db push` |
|---|---|---|
| Writes a `.sql` file | ✅ | ❌ |
| Reviewable in a PR | ✅ | ❌ |
| Replayable on another DB | ✅ | ❌ |
| Fast iteration | slower | fastest |
| Production-safe | with `deploy` | ❌ **never** |

Use it while you're still throwing model ideas around on a database you don't mind losing. The moment the shape stabilises, switch to `migrate dev`.

> **⚠️ The #1 beginner mistake.** `db push` in production leaves you with **no history and no rollback**, and it will happily drop a column to match the schema. See [§15.4](#154-using-db-push-in-production).

## 7.6 `prisma db pull` — introspection (the reverse direction)

```bash
npx prisma db pull
```

Reads an **existing** database and rewrites `schema.prisma` to match it. This is how you adopt Prisma on a legacy database: point it at the DB, pull, review the generated models, then `prisma generate`.

⚠️ It **overwrites** your schema file. Commit first.

## 7.7 `prisma migrate reset` — the big red button

```bash
npx prisma migrate reset
```

1. **Drops the database** (all data gone)
2. Recreates it
3. Replays every migration from scratch
4. Runs your seed script, if configured

Use it when your dev database and migration history have diverged and you just want a clean slate. Development only, obviously.

## 7.8 `prisma migrate status` and `resolve`

```bash
npx prisma migrate status     # which migrations are applied / pending / failed
npx prisma migrate resolve --applied 20260806162451_init    # mark as applied
npx prisma migrate resolve --rolled-back 20260806162451_init
```

`resolve` is the repair tool: when a production migration fails halfway, you fix the database by hand, then tell Prisma how to record it.

## 7.9 The workflow, as a picture

```
   Edit prisma/schema.prisma
             │
             ▼
   ┌─────────────────────┐
   │ Still prototyping?  │
   └──────┬───────┬──────┘
       yes│       │no
          ▼       ▼
   db push    migrate dev --name <describe_the_change>
      │            │  writes SQL → applies → generates types
      │            ▼
      │       Read the generated SQL. Edit it if it renames a column.
      │            ▼
      │       Commit schema.prisma + the migration folder together
      │            ▼
      │       CI: prisma migrate deploy → npm run build → npm start
      ▼
   prisma generate (manually, since db push does generate too but be sure)
```

> **💡 Golden rule.** `schema.prisma` and its migration folder are **one atomic commit**. Splitting them means a teammate can check out a schema whose migration doesn't exist — or worse, a migration for a schema they don't have.

---

# 8. CRUD Operations

This project's repository currently implements two operations. We'll dissect those in depth, then show the rest as you'd add them to the same file.

## 8.1 What exists today

[src/modules/auth/auth.repository.ts](src/modules/auth/auth.repository.ts) — the entire file:

```ts
import prisma from "../../prisma/prisma.js";
import type { User } from "../../generated/prisma/client.js";
import type { RegisterUserInput } from "./auth.types.js";

class AuthRepository {

   async findUserByEmail(email: string): Promise<User | null> {
    return prisma.user.findUnique({
        where : {
            email : email
        }
    }) ;
   }

   async createUser(input: RegisterUserInput): Promise<User> {
    return prisma.user.create({
        data :{
            name : input.name,
            email : input.email,
            password : input.password
        }
    })
   }

}

export default new AuthRepository()
```

Note `export default new AuthRepository()` — the same module-caching trick as the Prisma singleton. Every importer shares one instance.

## 8.2 `findUnique` — fetch by a unique field

```ts
prisma.user.findUnique({ where: { email: email } })
```

**SQL emitted:**
```sql
SELECT `User`.`id`, `User`.`name`, `User`.`email`, `User`.`password`,
       `User`.`role`, `User`.`isVerified`, `User`.`createdAt`, `User`.`updatedAt`
FROM `User`
WHERE `User`.`email` = ?
LIMIT 1;
-- params: ["someone@example.com"]
```

**Returns:** `User | null`.

**Why `findUnique` and not `findFirst`?**

| | `findUnique` | `findFirst` |
|---|---|---|
| `where` accepts | only `@id` / `@unique` fields | any field |
| Uses the index | ✅ guaranteed | maybe |
| Enforced by | the type `UserWhereUniqueInput` | nothing |

The type at [models/User.ts:257-269](src/generated/prisma/models/User.ts#L257-L269) ends with:

```ts
}, "id" | "email">
```

That final `"id" | "email"` is Prisma saying: *at least one of these two must be present*. Try `findUnique({ where: { name: "Bob" } })` and TypeScript rejects it — because `name` has no `@unique`, so MySQL would do a full table scan and might return several rows. Using `findUnique` is a **compile-time guarantee that your lookup hits an index**.

**`findUniqueOrThrow`** is the same query but throws `P2025` instead of returning `null` — useful when "not found" is genuinely exceptional.

## 8.3 `create` — insert one row

```ts
prisma.user.create({
  data: {
    name: input.name,
    email: input.email,
    password: input.password
  }
})
```

**SQL emitted** (two statements — MySQL can't `RETURNING`):
```sql
INSERT INTO `User` (`name`, `email`, `password`, `updatedAt`)
VALUES (?, ?, ?, ?);
-- params: ["Ada", "ada@example.com", "$2b$10$...", 2026-08-07T10:22:31.004Z]

SELECT `User`.`id`, `User`.`name`, … FROM `User` WHERE `User`.`id` = LAST_INSERT_ID();
```

**Four fields were omitted, and each is filled differently:**

| Field | Who supplies it | Mechanism |
|-------|-----------------|-----------|
| `id` | MySQL | `AUTO_INCREMENT` |
| `role` | MySQL | `DEFAULT 'USER'` |
| `isVerified` | MySQL | `DEFAULT false` |
| `createdAt` | MySQL | `DEFAULT CURRENT_TIMESTAMP(3)` |
| `updatedAt` | **Prisma** | injected into the `INSERT` — the column has no DB default (see [§5.4](#54-model--one-model--one-table)) |

The generated `UserCreateInput` at [models/User.ts:301-309](src/generated/prisma/models/User.ts#L301-L309) shows exactly which fields are optional:

```ts
export type UserCreateInput = {
  name: string          // required — no default
  email: string         // required — no default
  password: string      // required — no default
  role?: $Enums.Role    // optional — @default(USER)
  isVerified?: boolean  // optional — @default(false)
  createdAt?: Date | string
  updatedAt?: Date | string
}
```

The schema's `@default` directives became TypeScript's `?`. That is the schema-to-types pipeline working exactly as designed.

## 8.4 The rest of the CRUD surface

These aren't in the repo yet. Add them to `AuthRepository` (or a `UserRepository`) the same way.

### `findMany` — list, filter, sort, paginate

```ts
async listUsers(page: number, limit: number) {
  return prisma.user.findMany({
    where: { isVerified: true, role: "USER" },
    select: { id: true, name: true, email: true, createdAt: true },  // ← never `password`
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * limit,
    take: limit,
  });
}
```

```sql
SELECT `User`.`id`, `User`.`name`, `User`.`email`, `User`.`createdAt`
FROM `User`
WHERE `User`.`isVerified` = ? AND `User`.`role` = ?
ORDER BY `User`.`createdAt` DESC
LIMIT ? OFFSET ?;
```

Returns `[]` — never `null` — when nothing matches.

**Common filter operators**, all fully typed via `StringFilter` / `IntFilter` / `DateTimeFilter` in [commonInputTypes.ts](src/generated/prisma/commonInputTypes.ts):

```ts
where: {
  email:     { contains: "@gmail.com" },            // LIKE '%@gmail.com%'
  name:      { startsWith: "A" },                   // LIKE 'A%'
  id:        { in: [1, 2, 3] },                     // IN (1,2,3)
  createdAt: { gte: new Date("2026-01-01") },       // >=
  role:      { not: "ADMIN" },                      // <>
  AND: [{ isVerified: true }, { role: "USER" }],
  OR:  [{ email: { endsWith: ".edu" } }, { role: "ADMIN" }],
  NOT: { name: "" },
}
```

### `update` — modify by unique field

```ts
async verifyUser(id: number) {
  return prisma.user.update({
    where: { id },
    data: { isVerified: true },
  });
}
```

```sql
UPDATE `User` SET `isVerified` = ?, `updatedAt` = ? WHERE `User`.`id` = ?;
SELECT … FROM `User` WHERE `User`.`id` = ?;
```

Note `updatedAt` appearing without you asking — that's `@updatedAt`.

⚠️ **`update` throws `P2025` if no row matches.** It does not return `null`. Handle it ([§11.2](#112-p2025--record-not-found)) or use `updateMany`, which returns `{ count: 0 }` instead.

### `delete`

```ts
async deleteUser(id: number) {
  return prisma.user.delete({ where: { id } });
}
```

```sql
SELECT … FROM `User` WHERE `id` = ?;   -- fetch first, so it can be returned
DELETE FROM `User` WHERE `User`.`id` = ?;
```

Also throws `P2025` when the row is absent.

> **💡 Prefer soft deletes for users.** A hard `DELETE` on a `User` breaks every foreign key pointing at it and destroys audit history. Add `deletedAt DateTime?` and filter it out in reads.

### `upsert` — update if present, else create

```ts
async upsertByEmail(email: string, name: string, password: string) {
  return prisma.user.upsert({
    where:  { email },
    update: { name },
    create: { email, name, password },
  });
}
```

MySQL emits a `SELECT` then either `UPDATE` or `INSERT`.

⚠️ **`upsert` is not perfectly atomic.** Two concurrent requests for the same new email can both pass the `SELECT` and both attempt the `INSERT`; one gets `P2002`. Catch it and retry — don't assume upsert makes the race disappear.

### `count`

```ts
async countVerified() {
  return prisma.user.count({ where: { isVerified: true } });
}
```

```sql
SELECT COUNT(*) FROM `User` WHERE `User`.`isVerified` = ?;
```

### Existence checks — the important one for this project

[auth.service.ts:10-14](src/modules/auth/auth.service.ts#L10-L14) does this:

```ts
const isUserExist = await AuthRepository.findUserByEmail(email)
if (isUserExist) {
    throw new HttpError(409, "User already exists with this email");
}
```

That works, but it pulls **all eight columns including the bcrypt hash** across the wire just to test a boolean. A cheaper, safer dedicated method:

```ts
async userExistsByEmail(email: string): Promise<boolean> {
  const found = await prisma.user.findUnique({
    where: { email },
    select: { id: true },      // ← one integer, not a password hash
  });
  return found !== null;
}
```

```sql
SELECT `User`.`id` FROM `User` WHERE `User`.`email` = ? LIMIT 1;
```

> **⚠️ But a check-then-insert is still a race.** Between the `SELECT` and the `INSERT`, another request can create the same email. The `@unique` constraint in MySQL is the *only* real guarantee. So keep the friendly pre-check **and** catch `P2002` — belt and braces. See [§11.1](#111-p2002--unique-constraint-violation).

### `createMany`, `updateMany`, `deleteMany` — batch operations

```ts
await prisma.user.createMany({
  data: [
    { name: "A", email: "a@x.com", password: h1 },
    { name: "B", email: "b@x.com", password: h2 },
  ],
  skipDuplicates: true,     // ignore rows that violate @unique
});
```

One `INSERT INTO User (…) VALUES (…), (…)` instead of N round trips. Returns `{ count: 2 }`, **not the created rows** (MySQL can't return them).

### `$transaction` — all or nothing

Two forms:

```ts
// (a) Batch — independent queries, one transaction, run together
const [total, verified] = await prisma.$transaction([
  prisma.user.count(),
  prisma.user.count({ where: { isVerified: true } }),
]);

// (b) Interactive — when later steps depend on earlier ones
await prisma.$transaction(async (tx) => {
  const user = await tx.user.create({ data: { name, email, password } });
  await tx.profile.create({ data: { userId: user.id } });
  // any throw here rolls back BOTH inserts
});
```

⚠️ Inside form (b) you **must** use `tx`, not `prisma`. A `prisma.*` call uses a different connection and sits outside the transaction — so it won't be rolled back. This is the single most common transaction bug.

### `$queryRaw` — the escape hatch

```ts
const rows = await prisma.$queryRaw<{ role: string; c: bigint }[]>`
  SELECT role, COUNT(*) AS c FROM User GROUP BY role
`;
```

Use the **tagged template** form. `${email}` inside it becomes a bound `?` parameter, so it stays injection-safe. The `$queryRawUnsafe(string)` variant does **not** — treat it as a last resort ([§14.3](#143-sql-injection-prevention)).

### Full operation reference

| Method | Returns | Not-found behaviour | Typical use |
|--------|---------|---------------------|-------------|
| `findUnique` | `T \| null` | `null` | ★ [used here](src/modules/auth/auth.repository.ts#L7) |
| `findUniqueOrThrow` | `T` | throws `P2025` | when absence is a bug |
| `findFirst` | `T \| null` | `null` | first match on non-unique filter |
| `findMany` | `T[]` | `[]` | lists |
| `create` | `T` | — | ★ [used here](src/modules/auth/auth.repository.ts#L16) |
| `createMany` | `{ count }` | — | seeding, imports |
| `update` | `T` | throws `P2025` | edit one row |
| `updateMany` | `{ count }` | `{ count: 0 }` | bulk edits |
| `upsert` | `T` | — | idempotent writes |
| `delete` | `T` | throws `P2025` | remove one row |
| `deleteMany` | `{ count }` | `{ count: 0 }` | cleanup |
| `count` | `number` | `0` | pagination totals |
| `aggregate` | `{_sum,_avg,…}` | — | statistics |
| `groupBy` | `T[]` | `[]` | reporting |
| `$transaction` | depends | — | multi-step writes |
| `$queryRaw` | your type | — | SQL Prisma can't express |

---

# 9. Type Safety

## 9.1 The pipeline

```
prisma/schema.prisma          model User { email String @unique }
        │  prisma generate
        ▼
src/generated/prisma/         UserCreateInput, UserWhereUniqueInput,
  models/User.ts              UserSelect, User…
        │  import type
        ▼
auth.repository.ts            Promise<User | null>
        │  return value flows outward
        ▼
auth.service.ts               newUser is a User
        │
        ▼
auth.controller.ts            const { password, ...safeUser } = newUser
```

The database schema and the TypeScript types cannot disagree, because one *is generated from* the other.

## 9.2 The `User` model type

[client.ts:48](src/generated/prisma/client.ts#L48) exports:

```ts
export type User = Prisma.UserModel
```

which resolves to exactly the eight fields, correctly typed:

```ts
{
  id: number
  name: string
  email: string
  password: string
  role: Role          // "USER" | "ADMIN"
  isVerified: boolean
  createdAt: Date     // a real Date, not a string
  updatedAt: Date
}
```

The repository imports it at [auth.repository.ts:2](src/modules/auth/auth.repository.ts#L2):

```ts
import type { User } from "../../generated/prisma/client.js";
```

> **📝 Why `import type` and not plain `import`?** [tsconfig.json:34](tsconfig.json#L34) sets `"verbatimModuleSyntax": true`. Under that flag TypeScript emits your import statements almost verbatim — so a value-import of a type-only symbol would survive into the JS output and crash at runtime with "does not provide an export named 'User'". `import type` is fully erased at compile time. **In this project, always use `import type` for types.** The same reason explains [auth.controller.ts:1](src/modules/auth/auth.controller.ts#L1) (`import type { Request, Response }`) and [auth.repository.ts:3](src/modules/auth/auth.repository.ts#L3).

## 9.3 `UserCreateInput` and friends

[models/User.ts:301](src/generated/prisma/models/User.ts#L301):

```ts
export type UserCreateInput = {
  name: string
  email: string
  password: string
  role?: $Enums.Role
  isVerified?: boolean
  createdAt?: Date | string
  updatedAt?: Date | string
}
```

Access it through the `Prisma` namespace:

```ts
import { Prisma } from "../../generated/prisma/client.js";

async createUser(data: Prisma.UserCreateInput): Promise<User> {
  return prisma.user.create({ data });
}
```

Compare with what the repo does today — it defines its own interface at [auth.types.ts:3-8](src/modules/auth/auth.types.ts#L3-L8):

```ts
export interface RegisterUserInput {
    name : string ;
    email : string ;
    password : string ;
}
```

Both are defensible:

| | Hand-written `RegisterUserInput` | Generated `Prisma.UserCreateInput` |
|---|---|---|
| Couples the API to the DB shape | ❌ no | ✅ yes |
| Stays in sync automatically | ❌ no | ✅ yes |
| Can expose `role` / `isVerified` to clients | no — safer | **yes — dangerous** |

⚠️ Using `Prisma.UserCreateInput` as your **HTTP request type** would let a client POST `{"role": "ADMIN"}` and self-promote. A hand-written input type is a deliberate allow-list. **This repo made the right call** — keep DB types at the repository boundary and API types at the HTTP boundary.

The corollary: `createUser(input: RegisterUserInput)` only ever writes three fields, which is exactly why [auth.repository.ts:17-21](src/modules/auth/auth.repository.ts#L17-L21) spells them out one by one rather than spreading `...input`.

## 9.4 The generated type catalogue

| Type | Purpose | Where you'd use it |
|------|---------|--------------------|
| `User` | a full row | `Promise<User \| null>` |
| `Prisma.UserCreateInput` | `create({ data })` | repository create |
| `Prisma.UserUncheckedCreateInput` | create with raw FKs / explicit `id` | seeding |
| `Prisma.UserUpdateInput` | `update({ data })` | repository update |
| `Prisma.UserWhereInput` | any filter | `findMany` |
| `Prisma.UserWhereUniqueInput` | unique filter — **`"id" \| "email"`** here | `findUnique` |
| `Prisma.UserSelect` | field picker | typed `select` objects |
| `Prisma.UserOrderByWithRelationInput` | sorting | `orderBy` |
| `Role` | `"USER" \| "ADMIN"` | anywhere |
| `Prisma.UserGetPayload<T>` | ★ the type of a `select`/`include` result | see below |

### `UserGetPayload` — typing partial selections

When you `select`, the return type is **narrower** than `User`. Prisma infers this automatically:

```ts
const u = await prisma.user.findUnique({
  where: { id },
  select: { id: true, name: true, email: true },
});
// u is { id: number; name: string; email: string } | null
// u.password → compile error. The type doesn't have it.
```

To name that type — e.g. for a `PublicUser` returned from your API:

```ts
const publicUserSelect = {
  id: true, name: true, email: true, role: true, createdAt: true,
} satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;
```

Now `PublicUser` **cannot** contain `password` — the compiler enforces the security rule. This is strictly better than the runtime destructuring at [auth.controller.ts:22](src/modules/auth/auth.controller.ts#L22), because a forgotten `delete` is a compile error rather than a leak.

## 9.5 Why TypeScript + Prisma is more than convenience

1. **Refactors become mechanical.** Rename a field, run `prisma generate`, run `tsc`. The error list *is* your to-do list. In a raw-SQL project the same rename is a grep-and-pray.
2. **Whole error classes disappear.** Typos in field names, wrong types, comparing a `Date` to a `string`, forgetting a required field — all caught before the code runs.
3. **The editor knows your schema.** `prisma.user.` autocompletes to eight fields, not "whatever the DB happens to have."
4. **`strict: true` closes the last hole.** [tsconfig.json:14](tsconfig.json#L14) means `findUnique`'s `User | null` **must** be narrowed before use. `isUserExist.email` without the `if (!isUserExist)` guard at [auth.service.ts:33](src/modules/auth/auth.service.ts#L33) would not compile. The type system forces you to handle "not found".

---

# 10. Authentication Flow

## 10.1 Register — a full trace

**Request**
```http
POST /api/auth/register
Content-Type: application/json

{ "name": "Ada Lovelace", "email": "ada@example.com", "password": "secret123" }
```

**Step 1 — Route.** [auth.routes.ts:6](src/modules/auth/auth.routes.ts#L6)
```ts
authRouter.post("/register", registerUser);
```
Mounted under `/api/auth` at [app.ts:18](src/app.ts#L18).

**Step 2 — Validate.** [auth.controller.ts:10](src/modules/auth/auth.controller.ts#L10)
```ts
const validatedData = registerUserSchema.safeParse(data);
if (!validatedData.success) {
    return res.status(400).json({
        message: "Invalid input data",
        errors: validatedData.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
        })),
    });
}
```

Against [auth.validation.ts:3-7](src/modules/auth/auth.validation.ts#L3-L7):
```ts
export const registerUserSchema = z.object({
    name: z.string().min(2).max(100),
    email: z.email(),
    password: z.string().min(6).max(100)
});
```

**Why validate before Prisma at all?** Prisma checks *types*, not *rules*. `password: ""` is a perfectly valid `String` as far as Prisma is concerned. Zod enforces the business rules; Prisma enforces the schema. And critically, `safeParse` **strips unknown keys** — a client sending `{"role": "ADMIN"}` gets it silently dropped before it can reach `create`.

**Step 3 — Controller → Service.** [auth.controller.ts:21](src/modules/auth/auth.controller.ts#L21)
```ts
const newUser = await authService.registerUserService(validatedData.data);
```

**Step 4 — Service.** [auth.service.ts:8-26](src/modules/auth/auth.service.ts#L8-L26)
```ts
async registerUserService(input: RegisterUserInput) {
    const { name, email, password } = input;
    const isUserExist = await AuthRepository.findUserByEmail(email)
    if (isUserExist) {
        throw new HttpError(409, "User already exists with this email");
    }

    const hashedPassword = await hashPassword(password);
    const newUser = await AuthRepository.createUser({
        name: name,
        email: email,
        password: hashedPassword
    })

    return newUser;
}
```

Three business rules live here, and **none of them belong in the repository**: emails are unique, passwords are hashed before storage, a duplicate is a `409`.

**Step 5 — Repository.** `findUserByEmail` → `SELECT … WHERE email = ?`, then `createUser` → `INSERT`.

**Step 6 — Strip the password.** [auth.controller.ts:22](src/modules/auth/auth.controller.ts#L22)
```ts
const { password: _password, ...safeUser } = newUser;
```
The repository returned the full row including the bcrypt hash. The controller destructures it away before responding. It works — but see [§12.10](#1210-never-return-passwords) for the better approach.

**Response**
```json
{
  "message": "User registered successfully",
  "data": {
    "id": 1, "name": "Ada Lovelace", "email": "ada@example.com",
    "role": "USER", "isVerified": false,
    "createdAt": "2026-08-07T10:22:31.004Z",
    "updatedAt": "2026-08-07T10:22:31.004Z"
  }
}
```

Notice: `role`, `isVerified`, `createdAt` were **never sent by the client**. They came from the `@default` attributes in [schema.prisma](prisma/schema.prisma#L28-L30). Schema defaults are how you guarantee a client cannot set privileged fields.

## 10.2 Why business logic does not belong in repositories

Imagine collapsing the two layers:

```ts
// ❌ Anti-pattern
class AuthRepository {
  async createUser(input: RegisterUserInput) {
    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw new HttpError(409, "User already exists");   // HTTP in the DB layer
    const hashed = await bcrypt.hash(input.password, 10);            // crypto in the DB layer
    return prisma.user.create({ data: { ...input, password: hashed } });
  }
}
```

What breaks:

| Problem | Consequence |
|---------|-------------|
| Can't create a user without the uniqueness check | admin tooling and seed scripts can't reuse it |
| Can't insert an already-hashed password | importing users from another system is impossible |
| Knows about HTTP status codes | a CLI or a worker importing it gets nonsense errors |
| Can't be unit-tested without a database | every test needs MySQL running |
| Swapping bcrypt → argon2 touches the DB layer | unrelated concerns move together |

**The rule:**

> **Repositories answer "how do I read/write this data?"
> Services answer "what should happen, and when?"**

A repository method should be describable in one sentence with no "if". `findUserByEmail` → "select the user with this email." `createUser` → "insert this user." No conditionals, no crypto, no HTTP.

Verify the boundary by grepping: **`prisma` is imported in exactly one place outside `src/prisma/` and `src/generated/` — [auth.repository.ts:1](src/modules/auth/auth.repository.ts#L1).** If that ever becomes two places outside a repository, the architecture has leaked.

## 10.3 The login path — currently incomplete

[auth.service.ts:28-42](src/modules/auth/auth.service.ts#L28-L42):

```ts
async LoginUserService(input: LoginUserInput) {
    const { email, password } = input;
    const isUserExist = await AuthRepository.findUserByEmail(email);
    if (!isUserExist) {
      throw new HttpError(404, "User not found");
    }

    const isPasswordMatch = await decodePassword(password);
    if (!isPasswordMatch) {
      throw new HttpError(401, "Invalid password");
    }
    return isUserExist;
}
```

Four things are wrong or missing here. They're worth walking through, because each is a classic:

**🐛 1. The password check always passes.** [utils/password.ts:17-26](src/utils/password.ts#L17-L26):

```ts
export const decodePassword = async (password: string): Promise<boolean> => {
    const isPasswordMatch = await bcrypt.compare(
        password,
        password        // ← comparing the input against itself
    );
    return isPasswordMatch;
};
```

`bcrypt.compare(plaintext, hash)` needs **two** arguments: the submitted password and the stored hash. Passing the same value twice compares a password to itself — which is not a valid hash, so the result is meaningless, and the function never receives the hash from the database at all. Fix:

```ts
export const verifyPassword = async (
    plainPassword: string,
    hashedPassword: string
): Promise<boolean> => {
    return bcrypt.compare(plainPassword, hashedPassword);
};
```

and in the service: `await verifyPassword(password, isUserExist.password)`.

**🐛 2. The login route isn't registered.** [auth.routes.ts](src/modules/auth/auth.routes.ts) only mounts `/register`. `loginUser` is exported from the controller but unreachable. Add:
```ts
import { registerUser, loginUser } from "./auth.controller.js";
authRouter.post("/login", loginUser);
```

**🐛 3. Login validates with the wrong schema.** [auth.controller.ts:49](src/modules/auth/auth.controller.ts#L49) uses `registerUserSchema`, which requires `name` — so a valid login request (email + password only) is rejected with a 400. `LoginUserSchema` already exists at [auth.validation.ts:9-12](src/modules/auth/auth.validation.ts#L9-L12); use it.

**🔒 4. `404 User not found` is a user-enumeration leak.** Distinguishing "no such email" (404) from "wrong password" (401) lets an attacker discover which emails are registered. Return the **same** `401 Invalid credentials` for both, and ideally run a dummy bcrypt compare in the not-found branch so response timing doesn't leak either.

**5. No JWT is issued.** [utils/jwt.ts](src/utils/jwt.ts) is entirely commented out, so login returns the user object with no session token. Once uncommented, the flow becomes: verify password → `generateAccessToken({ sub: user.id, role: user.role })` → set an `httpOnly` cookie (`cookie-parser` is already wired at [app.ts:12](src/app.ts#L12)).

A corrected service:

```ts
async loginUserService(input: LoginUserInput) {
  const { email, password } = input;

  const user = await AuthRepository.findUserByEmail(email);
  if (!user) {
    throw new HttpError(401, "Invalid credentials");     // not 404
  }

  const isMatch = await verifyPassword(password, user.password);
  if (!isMatch) {
    throw new HttpError(401, "Invalid credentials");     // identical message
  }

  const token = generateAccessToken({ sub: user.id, role: user.role });
  const { password: _, ...safeUser } = user;
  return { user: safeUser, token };
}
```

> **📝 Note on `select` here.** This is the one query where you legitimately need the `password` column — you can't verify a hash you didn't fetch. Fetch it, use it, and never let it past the service boundary.

## 10.4 The missing auth middleware

[src/middlewares/auth.middleware.ts](src/middlewares/auth.middleware.ts) is empty. Once JWTs are issued, this is where protected routes get their user:

```ts
export const requireAuth = (req: Request, res: Response, next: NextFunction) => {
  const token = req.cookies?.accessToken;
  if (!token) return res.status(401).json({ message: "Unauthorized" });
  try {
    req.user = jwt.verify(token, env.JWT_SECRET) as { sub: number; role: Role };
    next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};
```

> **💡 Verify the token, don't hit the DB.** A JWT is self-contained — `jwt.verify` is a signature check with no query. Only load the user from Prisma when you need fresh data (e.g. checking `isVerified`, or that the account wasn't banned since the token was issued).

---

# 11. Error Handling

Every Prisma error carries a **code**. Match on the code, never on the message text — messages change between versions.

```ts
import { Prisma } from "../../generated/prisma/client.js";

try {
  await prisma.user.create({ data });
} catch (e) {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    e.code;      // "P2002"
    e.meta;      // { target: ["email"] }  ← which constraint
  }
}
```

## 11.1 `P2002` — unique constraint violation

**When:** inserting an email that already exists. The `@unique` at [schema.prisma:26](prisma/schema.prisma#L26) becomes `UNIQUE INDEX User_email_key`, and MySQL rejects the duplicate.

**Why you must handle it even though [auth.service.ts:10](src/modules/auth/auth.service.ts#L10) pre-checks:**

```
Request A: findUnique("ada@x.com") → null
Request B: findUnique("ada@x.com") → null      ← both saw "free"
Request A: INSERT → ✅
Request B: INSERT → ❌ P2002                    ← currently becomes a 500
```

The pre-check gives a friendly message in the common case. The constraint is the *actual* guarantee. Handle both:

```ts
// auth.repository.ts
import { Prisma } from "../../generated/prisma/client.js";

async createUser(input: RegisterUserInput): Promise<User> {
  try {
    return await prisma.user.create({
      data: { name: input.name, email: input.email, password: input.password },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new HttpError(409, "User already exists with this email");
    }
    throw e;
  }
}
```

> **⚠️ Note the `await` before `prisma.user.create`.** The current code writes `return prisma.user.create(...)` with no `await`. That's fine as-is, but the moment you wrap it in `try/catch`, the missing `await` means the promise is returned *before* it rejects — and your `catch` never fires. **`return await` inside `try/catch` is mandatory.**

Other `P2002` cases: `@@unique([a, b])` composite keys — `e.meta.target` tells you which.

## 11.2 `P2025` — record not found

**When:** `update`, `delete`, or `findUniqueOrThrow` matches nothing.

```ts
async updateUser(id: number, data: Prisma.UserUpdateInput) {
  try {
    return await prisma.user.update({ where: { id }, data });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") {
      throw new HttpError(404, "User not found");
    }
    throw e;
  }
}
```

Beginners expect `update` to return `null` for a missing row. **It throws.** Use `updateMany` (returns `{ count: 0 }`) if you'd rather branch on a count.

## 11.3 The full error taxonomy

| Class | Meaning | Recover? |
|-------|---------|----------|
| `PrismaClientKnownRequestError` | a documented `Pxxxx` code | ✅ map to an HTTP status |
| `PrismaClientValidationError` | wrong argument shape — **a bug in your code** | ❌ fix the code; 500 |
| `PrismaClientInitializationError` | can't reach the DB, bad `DATABASE_URL` | ❌ crash at boot |
| `PrismaClientRustPanicError` | internal engine failure | ❌ restart |
| `PrismaClientUnknownRequestError` | unmapped driver error | ❌ 500 |

### Codes worth memorising

| Code | Meaning | HTTP | Relevant here |
|------|---------|------|---------------|
| `P2002` | unique constraint failed | **409** | ★ `email @unique` |
| `P2025` | record not found | **404** | ★ update/delete |
| `P2003` | foreign key constraint failed | 409 | when relations are added |
| `P2000` | value too long for column | 400 | `name` > `VARCHAR(191)` |
| `P2011` | null constraint violation | 400 | missing required field |
| `P1001` | can't reach the database | 503 | DB down |
| `P1008` | operation timed out | 504 | pool exhausted / slow query |
| `P1017` | server closed the connection | 503 | idle timeout |
| `P3009` | a failed migration is blocking | — | fix with `migrate resolve` |
| `P3014` | can't create the shadow DB | — | grant `CREATE DATABASE` |

## 11.4 Validation errors are not Prisma's job

`PrismaClientValidationError` means you passed a malformed argument object — a typo'd field, a wrong type. It is **always** a programming error, never user input, because user input should never reach Prisma unvalidated. In this project Zod handles that at [auth.controller.ts:10](src/modules/auth/auth.controller.ts#L10), which is exactly right.

## 11.5 Transaction errors

Any throw inside `$transaction` rolls the whole thing back:

```ts
try {
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({ data });
    await tx.profile.create({ data: { userId: user.id } });
  });
} catch (e) {
  // Neither row exists now.
}
```

`P2034` (write conflict / deadlock) is retryable — MySQL detected two transactions blocking each other and killed one. Retry with a short backoff.

## 11.6 Centralise it — the missing error middleware

Right now, [auth.controller.ts:29-40](src/modules/auth/auth.controller.ts#L29-L40) repeats this in every handler:

```ts
} catch (err) {
    if (err instanceof HttpError) {
        return res.status(err.status).json({ message: err.message })
    }
    res.status(500).json({
        message: "Internal server error",
        error: err instanceof Error ? err.message : "Unknown error"
    })
}
```

And `loginUser` at [auth.controller.ts:66-71](src/modules/auth/auth.controller.ts#L66-L71) **forgot the `HttpError` branch entirely** — so its 404s and 401s come back as **500s**. That's exactly the bug duplicated error handling produces.

Fill in [src/middlewares/error.middleware.ts](src/middlewares/error.middleware.ts) once:

```ts
import type { Request, Response, NextFunction } from "express";
import { Prisma } from "../generated/prisma/client.js";
import { HttpError } from "../utils/http-error.js";

export const errorHandler = (
  err: unknown, _req: Request, res: Response, _next: NextFunction
) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ message: err.message });
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case "P2002": return res.status(409).json({ message: "Resource already exists" });
      case "P2025": return res.status(404).json({ message: "Resource not found" });
      case "P2003": return res.status(409).json({ message: "Related resource constraint failed" });
    }
  }

  console.error(err);                                   // full detail to the logs…
  return res.status(500).json({ message: "Internal server error" });   // …never to the client
};
```

Register it **last** in [app.ts](src/app.ts), after the routes:

```ts
app.use("/api/auth", authRouter);
app.use(errorHandler);        // ← must come after all routes
```

Then controllers shrink to their real job. In Express 5, async errors propagate automatically — no `try/catch` needed:

```ts
export const registerUser = async (req: Request, res: Response) => {
  const parsed = registerUserSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid input data", errors: parsed.error.issues });
  }
  const user = await authService.registerUserService(parsed.data);
  const { password: _password, ...safeUser } = user;
  return res.status(201).json({ message: "User registered successfully", data: safeUser });
};
```

> **🔒 Never echo the raw error to the client.** The current handler returns `error: err.message`. A Prisma error message can include the SQL, table names, column names, and sometimes parameter values. Log it server-side; send the client a generic message.

---

# 12. Best Practices

## 12.1 The Repository Pattern

**Rule:** the `prisma` import appears in repositories only. In this project that's [auth.repository.ts:1](src/modules/auth/auth.repository.ts#L1) — one file. Keep it that way.

```
✅  controller → service → repository → prisma
❌  controller → prisma
```

## 12.2 One Prisma Client

Import the singleton from [src/prisma/prisma.ts](src/prisma/prisma.ts). Never `new PrismaClient()` anywhere else. See [§6.3](#63-the-singleton--srcprismaprismats), and add the `globalThis` guard for `tsx watch`.

## 12.3 Transactions for multi-step writes

If two writes must both succeed or both fail, they belong in one `$transaction`. Use `tx`, never `prisma`, inside the callback.

## 12.4 Connection pooling

The pool lives in `PrismaMariaDb` ([prisma.ts:10](src/prisma/prisma.ts#L10)). Tune it via the connection string:

```
mysql://user:pass@host:3306/db?connection_limit=10&pool_timeout=20
```

A useful starting point: `connection_limit ≈ (MySQL max_connections × 0.8) / number_of_app_instances`. Too high starves MySQL; too low queues your requests. Don't call `$disconnect()` per request.

## 12.5 Environment variables

`DATABASE_URL` in `.env` (gitignored), read once in [prisma.config.ts](prisma.config.ts) and once in [prisma.ts](src/prisma/prisma.ts). Add a committed `.env.example`. Remove the insecure defaults from [env.ts](src/config/env.ts) — see [§14.5](#145-environment-variables).

## 12.6 Folder structure

This project uses **feature modules** — [src/modules/auth/](src/modules/auth/) holds routes, controller, service, repository, validation and types together. That beats layer-first folders (`controllers/`, `services/`, …) because a feature is a single folder to open, move, or delete. Adding posts means adding `src/modules/post/` with the same six files.

## 12.7 Don't duplicate queries

`findUserByEmail` exists once and is reused by both register ([auth.service.ts:10](src/modules/auth/auth.service.ts#L10)) and login ([auth.service.ts:32](src/modules/auth/auth.service.ts#L32)). That's the payoff: add `select` to it and both call sites improve at once.

## 12.8 Select only what you need

```ts
// ❌ pulls all 8 columns including the bcrypt hash
prisma.user.findUnique({ where: { email } })

// ✅ pulls one integer
prisma.user.findUnique({ where: { email }, select: { id: true } })
```

## 12.9 Move validation and errors into middleware

[src/middlewares/validate.middleware.ts](src/middlewares/validate.middleware.ts) is empty; fill it:

```ts
import type { ZodSchema } from "zod";
import type { Request, Response, NextFunction } from "express";

export const validate = (schema: ZodSchema) =>
  (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({
        message: "Invalid input data",
        errors: result.error.issues.map(i => ({ path: i.path.join("."), message: i.message })),
      });
    }
    req.body = result.data;      // now trusted and typed
    next();
  };
```

Routes become self-documenting:

```ts
authRouter.post("/register", validate(registerUserSchema), registerUser);
authRouter.post("/login",    validate(LoginUserSchema),    loginUser);
```

This also structurally prevents the bug in [§10.3](#103-the-login-path--currently-incomplete) — the schema is named right at the route.

## 12.10 Never return passwords

Today the repository returns the full `User` and the controller destructures the hash away at [auth.controller.ts:22](src/modules/auth/auth.controller.ts#L22). That works but is **opt-out**: forget it once, in one handler, and you ship hashes to clients.

Make it opt-**in** instead. Prisma 7 has a client-level `omit`:

```ts
const prisma = new PrismaClient({
  adapter,
  omit: {
    user: { password: true },     // globally excluded from every query…
  },
});
```

Then explicitly ask for it in the one place that needs it:

```ts
async findUserWithPassword(email: string) {
  return prisma.user.findUnique({
    where: { email },
    omit: { password: false },    // …re-included, deliberately, only here
  });
}
```

Now the password can only leak from a function that literally says `omit: { password: false }`. The compiler and a code reviewer both see it immediately.

## 12.11 Checklist

- [ ] `prisma` imported only in repositories
- [ ] exactly one `new PrismaClient()`, with a `globalThis` dev guard
- [ ] `query` logging disabled in production
- [ ] `select`/`omit` on every query that doesn't need all columns
- [ ] `P2002`/`P2025` handled, not just pre-checked
- [ ] schema + migration committed together
- [ ] `.env` gitignored, `.env.example` committed
- [ ] `postinstall: prisma generate` in package.json
- [ ] `migrate deploy` (not `db push`) in the deploy pipeline

---

# 13. Performance

## 13.1 `select` — fetch fewer columns

```ts
// what auth.service.ts:10 effectively does — 8 columns, one is a 60-char bcrypt hash
prisma.user.findUnique({ where: { email } })

// what an existence check should do
prisma.user.findUnique({ where: { email }, select: { id: true } })
```

At 10 000 rows the difference is real bandwidth, real deserialisation time, and — for the hash specifically — a real security improvement.

`select` and `omit` are mutually exclusive on the same query. `select` is an allow-list, `omit` a deny-list.

## 13.2 `include` — fetch relations

Once this project has relations:

```ts
const user = await prisma.user.findUnique({
  where: { id },
  include: { posts: true },           // all post columns
});

const user2 = await prisma.user.findUnique({
  where: { id },
  select: {
    id: true, name: true,
    posts: { select: { id: true, title: true }, take: 10 },   // nested select + limit
  },
});
```

Prisma issues **one query per relation level** (not a join by default) and stitches the results in JavaScript. Two levels = two queries — regardless of how many parent rows. That's how it avoids N+1 automatically.

## 13.3 Pagination

**Offset pagination** — simple, fine for small/medium data:
```ts
prisma.user.findMany({ skip: (page - 1) * limit, take: limit, orderBy: { id: "asc" } });
// LIMIT ? OFFSET ?
```
⚠️ `OFFSET 100000` makes MySQL scan and discard 100 000 rows. It gets slower the deeper you go.

**Cursor pagination** — constant time, correct under concurrent inserts:
```ts
prisma.user.findMany({
  take: 20,
  skip: 1,                       // skip the cursor row itself
  cursor: { id: lastSeenId },
  orderBy: { id: "asc" },
});
// WHERE id > ? ORDER BY id ASC LIMIT 20   ← an index seek
```
Use cursors for infinite scroll and any large dataset.

**Always pair a list with a count:**
```ts
const [items, total] = await prisma.$transaction([
  prisma.user.findMany({ skip, take, select: publicUserSelect }),
  prisma.user.count(),
]);
```
One transaction, so page and total are consistent.

## 13.4 Indexes

This schema has two, both implicit:

| Index | From | Used by |
|-------|------|---------|
| `PRIMARY KEY (id)` | `@id` | `findUnique({ where: { id } })` |
| `UNIQUE User_email_key (email)` | `@unique` | ★ `findUserByEmail` — [auth.repository.ts:8](src/modules/auth/auth.repository.ts#L8) |

Without that unique index, `findUserByEmail` would be a full table scan **on every registration and every login** — the hottest query in the app. `@unique` bought correctness *and* speed.

Add non-unique indexes for columns you frequently filter or sort by:

```prisma
model User {
  // …
  @@index([createdAt])            // ORDER BY createdAt DESC
  @@index([role, isVerified])     // WHERE role = ? AND isVerified = ?
}
```

**Composite index rule:** order matters. `@@index([role, isVerified])` serves `WHERE role = ?` and `WHERE role = ? AND isVerified = ?`, but **not** `WHERE isVerified = ?` alone — it's a phone book sorted by surname then first name.

⚠️ Every index slows down writes and consumes disk. Add them because a slow query log told you to, not preemptively.

## 13.5 The N+1 problem

The classic shape:

```ts
// ❌ 1 query for users + 1 query per user = 101 round trips
const users = await prisma.user.findMany({ take: 100 });
for (const u of users) {
  u.posts = await prisma.post.findMany({ where: { authorId: u.id } });
}
```

```ts
// ✅ 2 queries total, regardless of user count
const users = await prisma.user.findMany({ take: 100, include: { posts: true } });
```

**How to spot it:** `log: ["query"]` in [prisma.ts:14](src/prisma/prisma.ts#L14) is already on. If one HTTP request prints a burst of near-identical `SELECT`s differing only in the parameter, that's N+1.

> **💡 Prisma also auto-batches.** Independent `findUnique` calls made in the same tick get coalesced into a single `WHERE id IN (…)`. That covers some accidental N+1 — but never rely on it. Write the `include`.

## 13.6 Batch operations

```ts
// ❌ N round trips
for (const u of users) await prisma.user.create({ data: u });

// ✅ one INSERT with N value tuples
await prisma.user.createMany({ data: users, skipDuplicates: true });
```

Same for `updateMany` / `deleteMany`. Round trips, not row counts, are usually what's slow.

## 13.7 Reading the query log

With `log: ["query"]` you get:

```
prisma:query SELECT `User`.`id`, … FROM `User` WHERE `User`.`email` = ? LIMIT ?
prisma:query INSERT INTO `User` (`name`,`email`,`password`,`updatedAt`) VALUES (?,?,?,?)
```

Ask three questions of every request:
1. **How many queries fired?** More than you expected → N+1.
2. **How many columns came back?** All of them → add `select`.
3. **Is there a `WHERE` on an indexed column?** No → full table scan.

---

# 14. Security

## 14.1 Hash passwords before storing

[utils/password.ts:3-15](src/utils/password.ts#L3-L15):

```ts
export const hashPassword = async (password: string): Promise<string> => {
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);
    return hashedPassword;
};
```

Called at [auth.service.ts:16](src/modules/auth/auth.service.ts#L16), **in the service, before the repository is called**:

```ts
const hashedPassword = await hashPassword(password);
const newUser = await AuthRepository.createUser({ name, email, password: hashedPassword });
```

That ordering is the whole point. `createUser` receives an already-hashed string, so **the repository is structurally incapable of writing a plaintext password**. Prisma never sees the real password.

- bcrypt embeds a random salt in every hash — two users with the same password get different hashes.
- `saltRounds = 10` ≈ 100 ms per hash. That's deliberate: it makes offline brute-forcing expensive. Raise it as hardware improves; 12 is a reasonable modern choice.
- **Never** `md5`, `sha256`, or homemade schemes. They're fast, which is exactly wrong.

⚠️ `VARCHAR(191)` comfortably holds a 60-char bcrypt hash. If you switch to argon2 (~95 chars) it still fits, but check.

## 14.2 Never expose sensitive fields

Current approach — [auth.controller.ts:22](src/modules/auth/auth.controller.ts#L22) and [:60](src/modules/auth/auth.controller.ts#L60):

```ts
const { password: _password, ...safeUser } = newUser;
```

Correct, but opt-out and easy to forget. Ranked from weakest to strongest:

| Approach | Strength |
|----------|----------|
| destructure in the controller (today) | 🟡 works; one forgotten line = a leak |
| `select` without `password` in the repository | 🟢 the hash never leaves MySQL |
| client-level `omit: { user: { password: true } }` | 🟢🟢 secure by default, opt-in to expose |
| a `PublicUser` type via `UserGetPayload` | 🟢🟢🟢 the compiler rejects the leak |

Combine the last two: `omit` at the client for runtime safety, `UserGetPayload` for compile-time safety.

## 14.3 SQL injection prevention

Prisma is **parameterised by construction**. This:

```ts
prisma.user.findUnique({ where: { email: email } })
```

always produces:

```sql
SELECT … FROM `User` WHERE `User`.`email` = ?
```

with the value sent separately over the wire. Even if `email` is `"' OR 1=1 --"`, MySQL treats it as a literal string to compare — it is never parsed as SQL. **There is no string concatenation anywhere in the pipeline**, so there is no injection surface.

The one place you can undo this:

```ts
// ✅ safe — tagged template; ${email} becomes a bound parameter
await prisma.$queryRaw`SELECT * FROM User WHERE email = ${email}`;

// ❌ UNSAFE — plain string concatenation, classic injection
await prisma.$queryRawUnsafe(`SELECT * FROM User WHERE email = '${email}'`);
```

**Rule: never pass user input into `$queryRawUnsafe` or `$executeRawUnsafe`.** If you must build dynamic SQL, use `Prisma.sql`, `Prisma.join`, and `Prisma.empty` — they keep parameterisation intact.

Also note: identifiers (table and column names) **cannot** be parameterised in SQL. If a column name comes from user input, validate it against a hardcoded allow-list.

## 14.4 Validate before you touch the database

Zod at [auth.controller.ts:10](src/modules/auth/auth.controller.ts#L10) does two security jobs beyond type checking:

1. **Enforces rules Prisma doesn't know about** — `password.min(6)`, `email()` format.
2. **Strips unknown keys.** `z.object()` returns only declared fields. A client POSTing `{"name":"x","email":"a@b.c","password":"secret","role":"ADMIN","isVerified":true}` has `role` and `isVerified` silently dropped by `safeParse` before anything reaches Prisma.

That second property is a **privilege-escalation defence**, and it's why `...spread`ing raw `req.body` into `prisma.user.create({ data })` is dangerous — a mass-assignment vulnerability. This repo avoids it correctly by naming fields explicitly at [auth.repository.ts:17-21](src/modules/auth/auth.repository.ts#L17-L21).

## 14.5 Environment variables

✅ Done right: `.env` gitignored ([.gitignore:3](.gitignore#L3)); URL read from `process.env` in both [prisma.config.ts:10](prisma.config.ts#L10) and [prisma.ts:5](src/prisma/prisma.ts#L5); a fail-fast check at [prisma.ts:6-8](src/prisma/prisma.ts#L6-L8).

🔒 Needs fixing — [src/config/env.ts:7-10](src/config/env.ts#L7-L10):

```ts
JWT_SECRET: process.env.JWT_SECRET || "your_jwt_secret",
REFRESH_SECRET: process.env.REFRESH_SECRET || "your_refresh_secret",
```

If `JWT_SECRET` is unset in production, the app **silently signs tokens with a string that's published in this repo**. Anyone can forge an admin token. Secrets must never have defaults:

```ts
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export const env = {
  PORT: Number(process.env.PORT ?? 3000),
  DATABASE_URL: required("DATABASE_URL"),
  JWT_SECRET: required("JWT_SECRET"),
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN ?? "15m",
  REFRESH_SECRET: required("REFRESH_SECRET"),
  REFRESH_EXPIRES_IN: process.env.REFRESH_EXPIRES_IN ?? "7d",
};
```

A crash at boot is infinitely better than a silent authentication bypass. (Non-secrets like `PORT` may keep defaults.)

## 14.6 Other hardening already in place — and what's missing

[app.ts](src/app.ts) sets up `helmet()`, `cors()`, `express.json()`, `cookieParser()`. Good baseline. Still to do:

- **Give the app's MySQL user least privilege** — `SELECT, INSERT, UPDATE, DELETE` on one database. Never `root`. Migrations run under a separate, more privileged user.
- **Rate-limit `/api/auth/*`** — bcrypt at 10 rounds costs ~100 ms of CPU, so an unthrottled login endpoint is also a cheap DoS vector.
- **Configure CORS explicitly.** Bare `cors()` allows every origin.
- **Set a body size limit**: `express.json({ limit: "10kb" })`.
- **Turn off `query` logging in production** — it writes parameter values, including emails, to your logs ([§6.3](#63-the-singleton--srcprismaprismats)).
- **TLS to the database** in production: `?ssl={"rejectUnauthorized":true}` in `DATABASE_URL`.

---

# 15. Common Mistakes

## 15.1 Creating multiple PrismaClient instances

```ts
// ❌ in three different files
const prisma = new PrismaClient({ adapter });
```

Three pools, three times the connections, `ER_CON_COUNT_ERROR` under load.

```ts
// ✅
import prisma from "../../prisma/prisma.js";
```

**Also applies to hot reload.** `npm run dev` uses `tsx watch`, which re-executes [prisma.ts](src/prisma/prisma.ts) on every save. Add the `globalThis` guard from [§6.3](#63-the-singleton--srcprismaprismats).

## 15.2 Using Prisma inside controllers

```ts
// ❌
export const registerUser = async (req, res) => {
  const user = await prisma.user.create({ data: req.body });   // two mistakes at once
  res.json(user);
};
```

Untestable, unreusable, and `data: req.body` is a mass-assignment hole. This project does it right: `prisma` is imported in exactly one non-infrastructure file.

## 15.3 Skipping validation

`prisma.user.create({ data: req.body })` will happily accept `role: "ADMIN"` from a client. Prisma validates *types*, not *authorisation*. Always `safeParse` first — [§14.4](#144-validate-before-you-touch-the-database).

## 15.4 Using `db push` in production

`db push` writes no migration file. Consequences:

- No history — you cannot tell what changed or when.
- No rollback.
- It silently **drops** columns to make the DB match the schema.
- Other environments can't reproduce the change.

Production is always: `prisma migrate deploy`.

## 15.5 Not handling unique constraints

A pre-check alone leaves a race window ([§11.1](#111-p2002--unique-constraint-violation)). Two simultaneous registrations for the same email → one becomes a 500 instead of a 409. Catch `P2002`.

## 15.6 Forgetting `prisma generate`

Symptom: you added `isVerified` to the schema, and TypeScript says it doesn't exist. The generated client is stale. `migrate dev` regenerates automatically; `db push` and a fresh `git clone` do not — and since [src/generated/prisma/](src/generated/prisma/) is gitignored, **a clone has no client at all**. Add `"postinstall": "prisma generate"`.

## 15.7 Missing `await` inside `try/catch`

```ts
// ❌ the promise is returned before it rejects — catch never runs
try { return prisma.user.create({ data }); } catch (e) { /* dead code */ }

// ✅
try { return await prisma.user.create({ data }); } catch (e) { /* works */ }
```

[auth.repository.ts:16](src/modules/auth/auth.repository.ts#L16) currently returns without `await`. Harmless today (no try/catch), a silent bug the moment you add one.

## 15.8 Using `prisma` instead of `tx` inside a transaction

```ts
await prisma.$transaction(async (tx) => {
  const u = await tx.user.create({ data });
  await prisma.profile.create({ data: { userId: u.id } });   // ❌ outside the transaction
});
```

The second write uses a different connection. If the transaction rolls back, that row **stays**. Always `tx`.

## 15.9 Expecting `update`/`delete` to return `null`

They throw `P2025`. Only the `find*` family returns `null`.

## 15.10 Blindly accepting a destructive migration

The `Warnings:` block in [20260806162451_init/migration.sql](prisma/migrations/20260806162451_init/migration.sql#L1-L7) announces that `created_at` data will be lost — because Prisma read a rename as drop-plus-add. **Read every warning block, and edit the SQL when a rename is what you meant.** See [§5.4](#54-model--one-model--one-table).

## 15.11 Editing an applied migration

Prisma stores a checksum per migration in `_prisma_migrations`. Change an applied file and you get `P3006`. To fix a mistake, write a **new** migration.

## 15.12 Naming every migration `init`

Both folders in this repo are `_init`. Six months from now nobody can tell what changed. Use `--name add_role_and_timestamps`.

## 15.13 Committing the schema without the migration

They're one change. Commit them together.

## 15.14 Leaving `query` logging on in production

Slow, noisy, and it writes PII into your logs. Gate it on `NODE_ENV`.

## 15.15 Forgetting `.js` in relative imports

```ts
import { PrismaClient } from "../generated/prisma/client";      // ❌ ERR_MODULE_NOT_FOUND
import { PrismaClient } from "../generated/prisma/client.js";   // ✅
```

Required by `"type": "module"` + `"module": "NodeNext"`. This trips up everyone once — including on generated files. (Note it's `.js` even though the file on disk is `.ts`: ESM resolves the *emitted* filename.)

---

# 16. Commands Cheat Sheet

## Setup

| Command | What it does |
|---------|--------------|
| `npm install prisma @prisma/client` | install CLI + runtime |
| `npm install @prisma/adapter-mariadb` | ★ the driver adapter (required in v7) |
| `npx prisma init --datasource-provider mysql` | scaffold `schema.prisma` + config + `.env` |

## Daily development

| Command | What it does |
|---------|--------------|
| `npx prisma generate` | ★ regenerate [src/generated/prisma/](src/generated/prisma/). No DB access. Run after every schema edit and every clone. |
| `npx prisma migrate dev --name <name>` | ★ diff → write SQL → apply → generate. **Dev only.** |
| `npx prisma migrate dev --create-only` | write the SQL but don't apply it — so you can edit it first (renames!) |
| `npx prisma studio` | browser GUI at `localhost:5555` to view/edit rows |
| `npx prisma format` | reformat and align `schema.prisma` |
| `npx prisma validate` | check the schema for errors without touching the DB |
| `npx prisma db push` | apply the schema directly, **no migration file**. Prototyping only. |
| `npx prisma db pull` | introspect an existing DB and overwrite `schema.prisma` |
| `npx prisma db seed` | run the seed script from `prisma.config.ts` |
| `npx prisma db execute --file ./x.sql` | run a raw SQL file against the datasource |

## Migration management

| Command | What it does |
|---------|--------------|
| `npx prisma migrate deploy` | ★ **the production command.** Applies pending migrations only. |
| `npx prisma migrate status` | list applied / pending / failed migrations |
| `npx prisma migrate reset` | ⚠️ drop the DB, replay all migrations, reseed. **Dev only.** |
| `npx prisma migrate resolve --applied <name>` | mark a migration applied without running it |
| `npx prisma migrate resolve --rolled-back <name>` | clear a failed migration so you can retry |
| `npx prisma migrate diff --from-schema-datasource ... --to-schema-datamodel ...` | print the SQL diff between two states |

## Diagnostics

| Command | What it does |
|---------|--------------|
| `npx prisma version` | CLI, client, and engine versions |
| `npx prisma debug` | environment dump for bug reports |
| `DEBUG="prisma:*" npm run dev` | very verbose internal logging |

## This project's npm scripts

| Command | From | Does |
|---------|------|------|
| `npm run dev` | [package.json:10](package.json#L10) | `tsx watch src/server.ts` — hot-reloading dev server |
| `npm run build` | [package.json:11](package.json#L11) | `tsc` → [dist/](dist/) |
| `npm start` | [package.json:12](package.json#L12) | `node dist/server.js` |

**Recommended additions:**

```json
"scripts": {
  "dev": "tsx watch src/server.ts",
  "build": "prisma generate && tsc",
  "start": "node dist/server.js",
  "postinstall": "prisma generate",
  "db:migrate": "prisma migrate dev",
  "db:deploy": "prisma migrate deploy",
  "db:studio": "prisma studio",
  "db:reset": "prisma migrate reset"
}
```

## Getting this project running from scratch

```bash
git clone <repo> && cd prisma
npm install

# 1. create .env
echo 'DATABASE_URL="mysql://root:password@localhost:3306/prisma_db"' > .env

# 2. build the client — REQUIRED, the folder is gitignored
npx prisma generate

# 3. create the schema in MySQL
npx prisma migrate deploy      # or `migrate dev` on a fresh dev DB

# 4. run
npm run dev
# → Server listening on http://localhost:3000

# 5. verify
curl http://localhost:3000/health
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Ada","email":"ada@example.com","password":"secret123"}'
```

---

# 17. Learning Roadmap

```
  ┌─────────────────────────────────────────────────────────────┐
  │  STAGE 1 — FOUNDATIONS                          ~1 day      │
  ├─────────────────────────────────────────────────────────────┤
  │  Installation  →  prisma vs @prisma/client vs adapter       │
  │  prisma.config.ts  →  DATABASE_URL  →  prisma init          │
  │  📂 package.json · prisma.config.ts · .env                  │
  │  ✅ You can explain why Prisma 7 needs a driver adapter.    │
  └─────────────────────────────────────────────────────────────┘
                             ▼
  ┌─────────────────────────────────────────────────────────────┐
  │  STAGE 2 — SCHEMA                               ~2 days     │
  ├─────────────────────────────────────────────────────────────┤
  │  generator · datasource · model · enum                      │
  │  @id @unique @default @updatedAt · ? and [] modifiers       │
  │  📂 prisma/schema.prisma                                    │
  │  ✅ You can add a field and predict the SQL it generates.   │
  └─────────────────────────────────────────────────────────────┘
                             ▼
  ┌─────────────────────────────────────────────────────────────┐
  │  STAGE 3 — MIGRATIONS                           ~2 days     │
  ├─────────────────────────────────────────────────────────────┤
  │  migrate dev · generate · db push · migrate deploy · reset  │
  │  Read both files in prisma/migrations/ line by line         │
  │  📂 prisma/migrations/ · migration_lock.toml                │
  │  ✅ You know why the second migration warns about data loss.│
  └─────────────────────────────────────────────────────────────┘
                             ▼
  ┌─────────────────────────────────────────────────────────────┐
  │  STAGE 4 — CLIENT & CRUD                        ~3 days     │
  ├─────────────────────────────────────────────────────────────┤
  │  The singleton · log:["query"] · findUnique · create        │
  │  findMany · update · delete · upsert · count · filters      │
  │  📂 src/prisma/prisma.ts · auth.repository.ts               │
  │  ✅ You can read the SQL log and explain every statement.   │
  └─────────────────────────────────────────────────────────────┘
                             ▼
  ┌─────────────────────────────────────────────────────────────┐
  │  STAGE 5 — TYPES & ARCHITECTURE                 ~3 days     │
  ├─────────────────────────────────────────────────────────────┤
  │  UserCreateInput · UserWhereUniqueInput · UserGetPayload    │
  │  Repository → Service → Controller · import type            │
  │  📂 src/generated/prisma/models/User.ts · src/modules/auth/ │
  │  ✅ You can say why hashing lives in the service.           │
  └─────────────────────────────────────────────────────────────┘
                             ▼
  ┌─────────────────────────────────────────────────────────────┐
  │  STAGE 6 — RELATIONS                            ~4 days     │
  ├─────────────────────────────────────────────────────────────┤
  │  1-1 · 1-many · many-many · @relation · onDelete            │
  │  include · nested select · nested create                    │
  │  🛠 Exercise: add a Post model related to User.             │
  │  ✅ You can model a blog and query it in two SQL round trips│
  └─────────────────────────────────────────────────────────────┘
                             ▼
  ┌─────────────────────────────────────────────────────────────┐
  │  STAGE 7 — ERRORS & TRANSACTIONS                ~2 days     │
  ├─────────────────────────────────────────────────────────────┤
  │  P2002 · P2025 · P2003 · error middleware                   │
  │  $transaction (batch + interactive) · tx vs prisma          │
  │  🛠 Exercise: fill in src/middlewares/error.middleware.ts   │
  │  ✅ Duplicate registration returns 409, never 500.          │
  └─────────────────────────────────────────────────────────────┘
                             ▼
  ┌─────────────────────────────────────────────────────────────┐
  │  STAGE 8 — OPTIMISATION                         ~3 days     │
  ├─────────────────────────────────────────────────────────────┤
  │  select/omit · indexes · cursor pagination · N+1            │
  │  createMany · aggregate · groupBy · $queryRaw               │
  │  🛠 Exercise: make findUserByEmail select only what's needed│
  │  ✅ You spot an N+1 from the query log alone.               │
  └─────────────────────────────────────────────────────────────┘
                             ▼
  ┌─────────────────────────────────────────────────────────────┐
  │  STAGE 9 — PRODUCTION                           ongoing     │
  ├─────────────────────────────────────────────────────────────┤
  │  migrate deploy in CI · connection pool sizing              │
  │  logging by NODE_ENV · least-privilege DB user · TLS        │
  │  graceful $disconnect · seeds · client extensions           │
  │  ✅ You can deploy a schema change with zero downtime.      │
  └─────────────────────────────────────────────────────────────┘
```

## Exercises against this repository, in order

| # | Task | Teaches | Files |
|---|------|---------|-------|
| 1 | Wire up `POST /login` with `LoginUserSchema` | routing, validation | [auth.routes.ts](src/modules/auth/auth.routes.ts), [auth.controller.ts](src/modules/auth/auth.controller.ts) |
| 2 | Fix `decodePassword` to take two arguments | bcrypt, [§10.3](#103-the-login-path--currently-incomplete) | [utils/password.ts](src/utils/password.ts) |
| 3 | Add a `globalThis` guard to the singleton | connection pooling | [prisma.ts](src/prisma/prisma.ts) |
| 4 | Add `userExistsByEmail` using `select: { id: true }` | `select`, performance | [auth.repository.ts](src/modules/auth/auth.repository.ts) |
| 5 | Catch `P2002` in `createUser` | Prisma errors, races | [auth.repository.ts](src/modules/auth/auth.repository.ts) |
| 6 | Fill in `error.middleware.ts` and register it | centralised errors | [middlewares/](src/middlewares/) |
| 7 | Fill in `validate.middleware.ts`, use it in routes | middleware composition | [middlewares/](src/middlewares/) |
| 8 | Remove the secret defaults from `env.ts` | fail-fast config | [config/env.ts](src/config/env.ts) |
| 9 | Add `omit: { user: { password: true } }` to the client | secure by default | [prisma.ts](src/prisma/prisma.ts) |
| 10 | Uncomment `jwt.ts`, issue a token on login | auth flow | [utils/jwt.ts](src/utils/jwt.ts) |
| 11 | Add `requireAuth` and a protected `GET /me` | JWT middleware | [middlewares/auth.middleware.ts](src/middlewares/auth.middleware.ts) |
| 12 | Add a `Post` model with `authorId` + migration | relations | [schema.prisma](prisma/schema.prisma) |
| 13 | Add `GET /users` with cursor pagination | `findMany`, cursors | new repository method |
| 14 | Wrap user + profile creation in `$transaction` | atomicity | [auth.service.ts](src/modules/auth/auth.service.ts) |

## Where to look things up

| Question | Go to |
|----------|-------|
| What fields does `User` have? | [prisma/schema.prisma](prisma/schema.prisma) |
| What SQL does that produce? | [prisma/migrations/](prisma/migrations/) |
| What types exist for `User`? | [src/generated/prisma/models/User.ts](src/generated/prisma/models/User.ts) |
| How is the client constructed? | [src/prisma/prisma.ts](src/prisma/prisma.ts) |
| Where are the actual queries? | [src/modules/auth/auth.repository.ts](src/modules/auth/auth.repository.ts) |
| Where do business rules live? | [src/modules/auth/auth.service.ts](src/modules/auth/auth.service.ts) |
| Official docs | https://www.prisma.io/docs |

---

## Appendix — the twelve rules in one screen

1. **One `PrismaClient`.** Import [src/prisma/prisma.ts](src/prisma/prisma.ts); guard it on `globalThis` in dev.
2. **`prisma` only in repositories.** One import outside `src/prisma/` and `src/generated/`.
3. **Business logic in services.** Repositories have no `if`.
4. **Validate before you query.** Zod at the edge, always.
5. **`select` / `omit` deliberately.** Especially `password`.
6. **Catch `P2002` and `P2025`.** A pre-check is not a guarantee.
7. **`migrate deploy` in production.** `db push` never leaves your laptop.
8. **Read every migration before applying it.** Especially the `Warnings:` block.
9. **Commit schema + migration together.** One change, one commit.
10. **`prisma generate` after every schema change and every clone.**
11. **Secrets fail loudly.** No default values, ever.
12. **Watch the query log.** It is the fastest way to learn what Prisma actually does.
