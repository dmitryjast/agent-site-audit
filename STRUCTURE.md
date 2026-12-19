# Structure

How every agent repository is laid out, and why. The same rules apply when an agent lives
inside a host application (`src/ai/core/<feature>/` there instead of `src/<feature>/` here).

## The tree

```
src/
  index.ts                  public API: the host imports only from here
  <feature>/                the agent's job, one word: audit, chat, writer…
    <part>/                 one stage of the job: knowledge, search, embeddings, tools…
      <name>.ts             one main function or interface per file, named after it
      __tests__/            unit tests of this part
    <name>.ts               the step that ties the parts together (runAudit.ts, answer.ts)
    __tests__/              tests that cross parts
  providers/                shared: model factory and the model/price table
  net/                      shared: safeFetch for every URL that comes from outside
evals/                      quality of the model's work (paid runs, not in CI)
  fixtures/<demo>/          the demo company's data: a fictional business (see rule 10)
    site.ts                 loads it; the company facts the agent is given
  <kind>/                   one folder per thing measured: retrieval/, answers/, reports/…
    cases.ts                what each case expects
    graders.ts              checks written in code (exact, free)
    judge.ts                a second model checks behaviour (optional)
    report.ts               the saved result per case and the printed report
    run.ts                  run the cases, grade, save to results/
    regrade.ts              re-check saved results with the current graders (free)
  results/                  local run results (git-ignored)
examples/
  cli/run.ts                run the agent once on the demo data from the terminal
  <host>/                   reference integration, e.g. payload/ (Payload CMS + Next.js)
    README.md               Files, Steps, Environment, Launch
docs/                       README pictures and their source pages (see "Screenshots")
  <name>.png
  <name>.html
scripts/
  check-secrets.mjs         refuses keys and filled-in env files (npm run check, CI)
  screenshot.mjs            README screenshots with the installed Chrome
```

## Rules

1. **Folders by stage, from the first file.** Inside a feature, every stage of the job gets its
   own folder as soon as it exists, even with a single file in it. The folder names say what
   the agent does: `knowledge/ → search/ → answer`. Never group by file type: no `utils/`,
   `helpers/`, `types/`, `constants/`.
2. **Shared code sits next to the features, not inside one.** Models (`providers/`) and the
   safe network layer (`net/`) are used by every agent; a second feature in the same repository
   uses them as they are.
3. **One entry point.** `src/index.ts` lists the public API explicitly (no `export *`). The host
   application imports only from it. Evals, examples and scripts may import a part directly
   to measure it on its own.
4. **Core and host are separate.** Nothing in `src/` reads `process.env` or imports a framework
   or a database client. Keys, limits and storage are passed in as config or as small
   interfaces (`ChunkStore`, `VectorStore`); the host implements them in its adapter
   (`examples/<host>/` here, `src/ai/adapters/<host>/<feature>/` in the host application).
5. **Interfaces where there is a choice.** When a stage can be done in more than one way
   (keyword or vector search, local or hosted embeddings, Anthropic or OpenAI), the code has
   one interface and an implementation per way, and the README says how to choose.
6. **Tests live with the code they check.** A test of one part goes into that part's
   `__tests__/`; a test that crosses parts goes one level up. Unit tests never use the network,
   API keys or a database: models are mocked (`ai/test`), DNS and fetch are replaced.
7. **Tests check code, evals measure the model.** Evals are a separate folder with their own
   commands; they are never part of `npm test` or CI because they call paid APIs.
8. **Names.** Files in camelCase named after their main export (`syncIndex.ts` exports
   `syncIndex`); folders in lower case, one word where possible.
9. **Documentation follows the tree.** The README has the same tree with one line per file
   (every file, examples and evals included), a "Commands" table (what each command does,
   free or paid and how much), a "What the automated tests check" section and the integration
   choices; `AGENTS.md` repeats the layout for coding agents.
10. **No real company in the repository.** The agent runs and is measured on a fictional
    business in `evals/fixtures/<demo>/` (e.g. DemoCompany, `democompany.example` — a reserved
    domain): its pages or inputs, the facts the agent is given, the eval cases. The same demo
    feeds the CLI, the evals and the screenshots. No real client, no site the agent was first
    built for, no owner's company name — in code, tests, fixtures, examples, docs or commit
    messages. Measured numbers from a live deployment are quoted without naming it ("measured on
    a live bilingual services website"). Well-known public sites recorded as reference cases
    (`example.com`, `google.com`) are fine: they are neither clients nor the owner's.
11. **Keys never reach git.** Keys live only in the git-ignored `.env`; `.env.example` keeps empty
    values. `npm run check` starts with `check:secrets`, which refuses keys, tokens, private keys,
    database URLs with a password and filled-in env files in anything git would commit; CI runs
    it too. A key that reached a commit is revoked at the provider first: rewriting history does
    not un-publish it.
12. **Evals: free code never loads paid code.** `regrade.ts` and `report.ts` must not import
    `run.ts` (which calls the model as soon as it is loaded); shared types and the report live in
    `report.ts`. Commands are named `eval:<kind>`; filters by word select cases or variants.

## Adding something

- A new stage of the job → a new folder under the feature, with `__tests__/`.
- A new way to do an existing stage → a new implementation of that stage's interface, in the
  same folder, plus a line in the README's integration choices.
- A second feature in the same repository → a sibling of the first under `src/`, using the
  shared `providers/` and `net/`.

## Screenshots

A README opens with a picture of the agent at work when it has a visible result (a chat window,
a report, an e-mail). How to take it:

1. **A static page, never a real site.** `docs/<name>.html` reproduces the host widget's markup
   and styles from `examples/<host>/` with a **demo colour scheme** (not the colours of any real
   brand) on a simple page of the demo company in the background. No browser frame, no admin,
   no real URLs.
2. **Real output.** The text in the picture is the agent's real, unedited output on the demo
   data (`npm run try`: paid, run only with approval). Several questions asked one at a time
   may share one picture: say so. Only if no run is possible, use illustrative text and label
   it as such.
3. **The caption** under the picture names what it shows, the model, the time and the cost of
   the run, e.g. "Both answers are real, unedited output of `npm run try` (Claude Haiku 5.5,
   2.7 s and $0.0007 each)".
4. **Nothing private**: no personal data, no names of real people or companies, no keys, no
   admin links, no e-mail addresses other than `@<demo>.example`.
5. **Take it** with `npm run screenshot -- docs/<name>.html <width> <height>`: the Chrome
   installed on the machine, headless, at 2× for sharp text. Width about 1200 px for a page
   (about 760 px for an email); the height chosen so that **nothing is cut** (the page's scroll
   areas show all their content — check the picture). Under 600 KB: for a long page add the
   scale `1.5` as the fourth argument (resizing the PNG afterwards makes it heavier, not lighter).
6. **Keep the source.** Commit `<name>.html` next to `<name>.png`, with a comment at its top:
   what it shows, the exact re-shoot command, the model and the date of the answers. Re-shoot
   when the widget or the answers change.
7. **Embed** it at the top of "What it does":
   `![What it shows, in words](docs/<name>.png)` followed by the caption in `<sub>…</sub>`.

