/**
 * Screenshots of the app for the design system's Reference assets, taken from the e2e test
 * server with fixture data, never from a real deployment. Writes dist/design-system/shots/.
 *
 * Usage: bun run build:web && bun run tools/design-system/shots.ts
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startBrowserApp, uploadArtifact } from "../../e2e/support.ts";

const ROOT = join(import.meta.dir, "../..");
const out = join(ROOT, "dist/design-system/shots");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
const shoot = { type: "jpeg", quality: 85 } as const;

const doc = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
  body{font-family:system-ui,sans-serif;max-width:46rem;margin:3rem auto;padding:0 1.5rem;color:#1f2328;line-height:1.55}
  h1{font-size:2rem;margin-bottom:.25rem} table{border-collapse:collapse;width:100%} td,th{border-bottom:1px solid #ddd;padding:.4rem;text-align:left}
  .kpi{display:flex;gap:1rem}.kpi div{flex:1;border:1px solid #ddd;border-radius:8px;padding:1rem}.kpi b{display:block;font-size:1.6rem}
  </style></head><body>${body}</body></html>`;

const app = await startBrowserApp({ publicLinks: true, teams: true });
try {
  const draft = await uploadArtifact(app, {
    title: "Q4 retention report",
    html: doc("Q4", "<h1>Q4 retention report</h1><p>Draft: cohort tables only.</p>"),
  });
  const report = await uploadArtifact(app, {
    title: "Q4 retention report",
    artifactId: draft,
    description: "Monthly cohorts, churn by plan, and the three changes that moved retention.",
    html: doc(
      "Q4 retention report",
      `<h1>Q4 retention report</h1><p>Retention rose from 71% to 76% across the quarter.</p>
      <div class="kpi"><div>Month-2 retention<b>76%</b></div><div>Churned accounts<b>412</b></div><div>Net revenue retention<b>108%</b></div></div>
      <h2>Churn by plan</h2><table><tr><th>Plan</th><th>Oct</th><th>Nov</th><th>Dec</th></tr>
      <tr><td>Starter</td><td>6.1%</td><td>5.4%</td><td>4.9%</td></tr><tr><td>Team</td><td>3.2%</td><td>2.9%</td><td>2.7%</td></tr>
      <tr><td>Enterprise</td><td>0.8%</td><td>0.9%</td><td>0.7%</td></tr></table>
      <h2>What changed</h2><p>The onboarding checklist, annual billing reminders, and the export fix shipped in November.</p>`,
    ),
  });
  await uploadArtifact(app, {
    title: "Support macros cleanup",
    description: "Which of the 212 saved replies to keep, merge or delete.",
    html: doc("Macros", "<h1>Support macros cleanup</h1>"),
  });
  await uploadArtifact(app, {
    title: "Hiring loop: backend engineer",
    description: "Interview stages, rubric and the take-home exercise.",
    html: doc("Hiring", "<h1>Hiring loop: backend engineer</h1>"),
  });
  const proposal = await uploadArtifact(app, {
    title: "Checkout redesign proposal",
    description: "Two-step checkout with saved addresses. Asks for a decision on guest checkout.",
    html: doc(
      "Checkout",
      "<h1>Checkout redesign proposal</h1><p>Move payment to the second step and keep the cart visible.</p>",
    ),
  });
  await uploadArtifact(app, {
    title: "Incident review: search latency",
    description: "Timeline, cause and follow-ups for the 40-minute search slowdown on 3 December.",
    markdown: true,
    html: "# Incident review: search latency\n\n## Timeline\n\n- 14:02 alerts fire\n- 14:41 index rebuilt\n\n## Follow-ups\n\n1. Cap the rebuild batch size.\n",
  });
  await uploadArtifact(app, {
    title: "API migration plan",
    description: "Moving v1 clients to v2 by March, with the endpoints that change.",
    html: doc("API", "<h1>API migration plan</h1><p>Three phases, one per client group.</p>"),
  });
  const audit = await uploadArtifact(app, {
    title: "Onboarding flow audit",
    html: doc(
      "Audit",
      "<h1>Onboarding flow audit</h1><p>Seven screens, four with a drop-off above 10%.</p>",
    ),
  });
  await uploadArtifact(app, {
    title: "Release notes 0.9",
    description: "What is new in the upload plugin.",
    markdown: true,
    html: "# Release notes 0.9\n\n- Infinite scroll in the gallery\n- Unread marks on cards\n",
  });

  const as = async (sub: string, name: string) =>
    app.server.signIn({ sub, email: `${sub}@acme.example`, email_verified: true, name });
  const post = async (cookie: string, path: string, method: string, body: unknown) => {
    const response = await fetch(`${app.server.origin}${path}`, {
      method,
      headers: { cookie, "content-type": "application/json", origin: app.server.origin },
      body: JSON.stringify(body),
    });
    if (!response.ok)
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return response.json();
  };
  const ana = await as("ana", "Ana Ruiz");
  const ben = await as("ben", "Ben Okafor");
  const first = (await post(ana, `/api/artifacts/${report}/comments`, "POST", {
    body: "Can we split Starter churn by signup channel? The paid-search cohort looks different.",
  })) as { comment: { id: string } };
  await post(ben, `/api/artifacts/${report}/comments`, "POST", {
    body: "Yes. I will add it to the next version.",
    parentId: first.comment.id,
  });
  await post(ben, `/api/artifacts/${proposal}/comments`, "POST", {
    body: "Guest checkout should stay. 31% of orders use it.",
  });
  const solvedThread = (await post(ben, `/api/artifacts/${report}/comments`, "POST", {
    body: "The Enterprise row still uses last year's plan names, so the totals do not match the billing export.",
  })) as { comment: { id: string } };
  await post(ana, `/api/artifacts/${report}/comments/${solvedThread.comment.id}`, "PATCH", {
    solved: true,
  });
  await post(await app.server.signIn(), `/api/artifacts/${audit}/status`, "PATCH", {
    status: "solved",
  });

  for (const scheme of ["light", "dark"] as const) {
    const context = await app.signedIn();
    const page = await context.newPage();
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${app.server.origin}/?status=all`);
    await page.waitForSelector(".card");
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/gallery-${scheme}.jpg`, ...shoot });
    if (scheme === "light") {
      await page.goto(`${app.server.origin}/a/${report}?comment=${first.comment.id}`);
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${out}/artifact-comments.jpg`, ...shoot });
      await page.goto(`${app.server.origin}/profile`);
      await page.waitForTimeout(1000);
      await page.screenshot({ path: `${out}/profile.jpg`, ...shoot });
    }
    await context.close();
  }
  const anonymous = await app.anonymous();
  const signin = await anonymous.newPage();
  await signin.setViewportSize({ width: 1440, height: 900 });
  await signin.goto(app.server.origin);
  await signin.waitForTimeout(1000);
  await signin.screenshot({ path: `${out}/sign-in.jpg`, ...shoot });
} finally {
  await app.stop();
}

const git = (...args: string[]) =>
  Bun.spawnSync(["git", ...args], { cwd: ROOT })
    .stdout.toString()
    .trim();
const branch = git("rev-parse", "--abbrev-ref", "HEAD");
const sha = git("rev-parse", "--short", "HEAD");
const date = new Date().toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
});
await writeFile(join(out, "taken.json"), `${JSON.stringify({ ref: `${branch}@${sha}`, date })}\n`);
console.log(`Screenshots in ${out}`);
