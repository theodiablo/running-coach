import { PROJECT_REF } from "./client";

export const REPO = "theodiablo/running-coach";
const SB = `https://supabase.com/dashboard/project/${PROJECT_REF}`;

export const workflowUrl = (file: string): string => `https://github.com/${REPO}/actions/workflows/${file}`;

// Scheduled jobs whose last run is shown on Today.
export const JOBS = [
  { file: "log-scan.yml", label: "Log scan" },
  { file: "db-backup.yml", label: "Database backup" },
  { file: "race-crawler.yml", label: "Race crawler" },
  { file: "admin-metrics-digest.yml", label: "Weekly digest" },
  { file: "deploy.yml", label: "Site deploy" },
  { file: "deploy-supabase-functions.yml", label: "Functions deploy" },
] as const;

export const LINK_GROUPS: readonly { title: string; note: string; links: readonly { label: string; href: string }[] }[] = [
  {
    title: "Supabase logs",
    note: "Full lines, with addresses and messages, stay in Supabase.",
    links: [
      { label: "API gateway (access log)", href: `${SB}/logs/edge-logs` },
      { label: "Edge functions", href: `${SB}/logs/edge-functions-logs` },
      { label: "Auth", href: `${SB}/logs/auth-logs` },
      { label: "Postgres", href: `${SB}/logs/postgres-logs` },
      { label: "Log explorer", href: `${SB}/logs/explorer` },
    ],
  },
  {
    title: "Supabase project",
    note: "Anything the panel has no button for is done here.",
    links: [
      { label: "Security advisors", href: `${SB}/advisors/security` },
      { label: "Edge functions", href: `${SB}/functions` },
      { label: "SQL editor", href: `${SB}/sql/new` },
      { label: "Table editor", href: `${SB}/editor` },
    ],
  },
  {
    title: "Jobs",
    note: "Open a workflow to read its last run or start one.",
    links: [
      ...JOBS.map((j) => ({ label: j.label, href: workflowUrl(j.file) })),
      { label: "Terraform", href: workflowUrl("terraform.yml") },
      { label: "All runs", href: `https://github.com/${REPO}/actions` },
    ],
  },
  {
    title: "Elsewhere",
    note: "",
    links: [
      { label: "Crashes (PostHog)", href: "https://eu.posthog.com/error_tracking" },
      { label: "Play Console", href: "https://play.google.com/console" },
      { label: "App Store Connect", href: "https://appstoreconnect.apple.com/" },
      { label: "RevenueCat", href: "https://app.revenuecat.com/" },
      { label: "Email sending (SES)", href: "https://eu-west-1.console.aws.amazon.com/ses/home?region=eu-west-1#/account" },
    ],
  },
];
