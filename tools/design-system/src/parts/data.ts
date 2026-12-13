import type { CommentData, Version } from "./artifact.tsx";
import type { FolderRow } from "./chrome.tsx";
import type { CardData } from "./gallery.tsx";

export const data = {
  cards: [
    {
      id: "a1",
      title: "Q4 retention report",
      description: "Monthly cohorts, churn by plan, and the three changes that moved retention.",
      versionCount: 3,
      comments: 4,
      newComments: 2,
      seen: 2,
      updatedMinutesAgo: 40,
    },
    {
      id: "b2",
      title: "Checkout redesign proposal",
      description: "Two-step checkout with saved addresses. Asks for a decision on guest checkout.",
      comments: 1,
      seen: "not-opened",
      creator: "Ben Okafor",
    },
    {
      id: "c3",
      title: "Incident review: search latency",
      description:
        "Timeline, cause and follow-ups for the 40-minute search slowdown on 3 December.",
      solved: true,
      versionCount: 2,
    },
    {
      id: "d4",
      title: "API migration plan",
      description: "Moving v1 clients to v2 by March, with the endpoints that change.",
      change: "version",
      versionCount: 4,
      publicLink: true,
    },
    {
      id: "e5",
      title: "Onboarding flow audit",
      description: "Seven screens, four with a drop-off above 10%.",
      private: true,
      creator: "Chen Wei",
    },
    {
      id: "f6",
      title: "Release notes 0.9",
      description: "What is new in the upload plugin.",
      archived: true,
    },
  ] as CardData[],
  folders: [
    { name: "Reports", count: 12, children: true, expanded: true },
    { name: "Quarterly", count: 4, depth: 1 },
    { name: "Proposals", count: 7 },
    { name: "Incidents", count: 3 },
  ] as FolderRow[],
  comments: [
    {
      author: "Ana Ruiz",
      minutesAgo: 95,
      quote: "Retention rose from 71% to 76%",
      body: "Can we split Starter churn by signup channel? The *paid-search* cohort looks different.",
      replies: [
        { author: "Ben Okafor", minutesAgo: 60, body: "Yes. I will add it to the next version." },
      ],
    },
    {
      author: "Chen Wei",
      minutesAgo: 600,
      body: "Plan names are out of date.",
      solvedBy: "Ana Ruiz",
      replies: [{ author: "Ana Ruiz", minutesAgo: 400, body: "Fixed in v3." }],
    },
  ] as CommentData[],
  versions: [
    {
      number: 3,
      creator: "Ana Ruiz",
      meta: "40 minutes ago · 1.2 KiB",
      current: true,
      selected: true,
    },
    { number: 2, creator: "Ana Ruiz", meta: "yesterday · 1.1 KiB" },
    { number: 1, creator: "Ben Okafor", meta: "3 days ago · 582 B" },
  ] as Version[],
};
