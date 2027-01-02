# Infrastructure (Terraform)

AWS resources for this app, in account `703323013899`, region `eu-west-1`.

This covers the database-backup bucket and its OIDC role, the two Terraform CI
roles, and the pre-existing site (S3 + CloudFront), deploy role, and inbound
SES configuration — adopted via `import` blocks; see
[Adopting existing resources](#adopting-existing-resources).

## Prerequisites

- Terraform `~> 1.17` (`terraform version`).
- AWS credentials with permission to manage S3 and IAM in the account.

## How it gets deployed

CI, via `.github/workflows/terraform.yml`:

- **Pull requests** touching `infra/` get a `terraform plan` posted as a comment
  (replaced in place on each push, not appended). Read-only: the plan role
  cannot write to AWS at all.
- **Merges to `main`** run `terraform apply`. Merging is what changes AWS.

So the normal workflow is to open a PR and read the plan comment. Nothing is
applied until it merges.

### Running it locally

Still supported, and needed for anything CI cannot do (bootstrapping, imports,
inspecting state):

```bash
cd infra
terraform init
terraform plan      # always read this before applying
terraform apply
```

Local applies use your own AWS credentials, which are broader than the CI role.
Prefer letting CI apply, so that what ran is recorded against a merge commit.

### Destructive plans are blocked

Apply refuses any plan that destroys or replaces a resource. To go through with
one, dispatch the workflow manually with `allow_destroy: true`.

Everything here is either irreplaceable (the backup bucket) or in the path of a
live deploy (the roles), so an unattended destroy-on-merge is not a failure mode
worth having. The backup bucket additionally carries `prevent_destroy`, which
stops such a plan from being generated in the first place — deleting it means
removing that line in its own reviewed commit.

Note that "replace" counts as destructive. Renaming a resource, or changing an
attribute that forces replacement, will trip this guard. That is intended: on a
bucket, replacement means the data goes away.

### A distribution edit also "changes" two IAM policies

`role_boundary` and `tf_apply` interpolate `aws_cloudfront_distribution.site.arn`,
so any in-place edit to the distribution defers those policy documents to apply
and the plan lists both policies as updated (`known after apply`), plus the two
deferred data reads in the PR comment's count. The ARN doesn't change in place,
so they apply identical; only a *replaced* distribution would really change them.

### The CI roles, and what they can do

| Role | Secret | Trust | Can |
| --- | --- | --- | --- |
| `GitHub-Actions-RunApp-tf-plan` | `AWS_TF_PLAN_ROLE_ARN` | pull requests + `main` | read only |
| `GitHub-Actions-RunApp-tf-apply` | `AWS_TF_APPLY_ROLE_ARN` | `terraform-apply` environment | read/write, scoped |
| `GitHub-Actions-RunApp-deploy` | `AWS_DEPLOY_ROLE_ARN` | `production` environment | write the site and admin buckets, invalidate, security headers |
| `GitHub-Actions-RunApp-backup` | `AWS_BACKUP_ROLE_ARN` | `backup` environment | write/prune/list backups (never read one) |
| `GitHub-Actions-RunApp-preview` | derived from `AWS_DEPLOY_ROLE_ARN` | pull requests + `main` (dispatch) | write/delete under `pr/` in the previews bucket, invalidate; also the site bucket's `pr/` until the legacy grants go (below) |

The last three carry the **CI role boundary** (`run-app-ci-role-boundary`,
`role_boundary.tf`): the union of what they need, with no IAM and no read of a
backup. The apply role may create a project role, or write what one may do,
only while it carries that boundary (`ManageProjectRolePermissions`), cannot
remove a boundary, and cannot rewrite this one, so no role it creates or edits
can exceed it. Widening the boundary is a local apply.

No CI role can read the *contents* of any S3 object except the state file:
the read policy grants bucket-level actions against bucket ARNs, never
`bucket/*`. A CI role cannot download a backup tarball. The one exception is
the restore role below, which this configuration does not manage.

The apply role's S3 writes are confined to buckets named `run-app-*`, plus the
two adopted buckets that predate that naming convention
(`run.camboulive.solutions` and `ses-inbound-camboulive-solutions`), and its
IAM writes to roles named `GitHub-Actions-RunApp-*`, plus users under
`/system/run-app-*` (the SES SMTP credentials) and policies named
`run-app-*`. Creating one of those users, or writing its inline policy, is
allowed **only for a principal carrying the send-only permissions boundary** —
without that condition, "CI can create an IAM user" would mean "CI can mint a
durable administrative access key", which is worse than the role path because a
static key outlives the OIDC role that made it. Explicit Denys apply on top: it
cannot modify either CI role (including itself), cannot attach
`AdministratorAccess`, `IAMFullAccess` or `PowerUserAccess` to any role or user,
cannot rewrite or delete either permissions boundary or remove one from a role,
cannot delete the state bucket or either adopted bucket, and cannot change the
policy, ACL, public-access block, versioning, encryption, lifecycle or
replication of the state or backup bucket. Each of those means a local apply,
including a provider or lock-file bump that merely produces a diff on one of the
backup bucket's resources —
deliberately, since bucket-level *configuration* on the other buckets is
routine and none of these ever is.

CloudFront and SES writes (`ManageCloudFront`, `ManageSes` in
`terraform_roles.tf`) are mostly **not** resource-scoped: creates have no ARN
to name yet, origin access controls have no IAM resource type at all, and SES's
mutating actions don't take one either, so those statements grant on `*`.
Distributions are the exception and are treated as one: `UpdateDistribution`
and `DeleteDistribution` — the two that can break or delete a live site — are
pinned to this project's distributions (`ManageSiteDistribution`). Adding
another distribution therefore means widening that statement first, from a
workstation, because of `DenySelfModification`. CloudFront Functions follow the
same line: `CreateFunction` takes no resource ARN and sits in
`ManageCloudFront`, but update, publish and delete are pinned to the one
function this configuration owns (`ManageWatchPageFunction`), because a
function runs on every request it is attached to.

Route 53 sits in between. `ChangeResourceRecordSets` is pinned to the one
hosted zone (`ManageAuthMailDns`), but Route 53 has no record-level resource
type, so within that zone the grant reaches the apex MX that receives mail and
the alias that serves the live site, not just the auth records. Terraform
changes only what it declares, so the exposure is a future bug in `infra/`
rather than a standing capability — but it is the widest of the scoped grants,
and worth knowing before adding records here.

**Be honest about the residual risk.** A role that can create IAM roles and
users and attach policies is close to an administrative credential. The two
boundaries cap what any role or user it creates can do, and
`DenyDataBucketReconfiguration` keeps it from exposing, replicating or expiring
the state and backup buckets (changing their policy, ACL, public-access block,
versioning, encryption, lifecycle or replication is a local apply). What it can
still do is re-trust a bounded role (`UpdateAssumeRolePolicy` takes no
condition on the new policy), handing an outsider that role's bounded
permissions, the deploy role's site writes included. That is why the apply role
itself is reachable only from the `terraform-apply` environment. The
CloudFront/SES widening adds a second, different kind of risk: for everything
that can't be pinned to an ARN, a bug in a future `infra/` change could touch
**any** SES identity or origin access control in the account, not just this
project's — there is no IAM-level backstop for that, only code review of what
merges. Accepting both risks is the price of applying from CI; the alternative
is plan-only in CI with apply staying manual. If the account ever holds
anything materially more sensitive than it does today, revisit this with a
permissions boundary or a dedicated account per project.

### The restore role

`db-restore.yml` has to read a dump, which no role above may do. Its role,
`RunApp-restore` (`s3:GetObject` and `ListBucket` on the backup bucket, nothing
else), is therefore **not in this configuration**: it is a root of its own,
`infra/restore/`, with its own state key, applied from a workstation only.
Two reasons it cannot live here. The CI role boundary has no `GetObject` on the
backups, so the apply role could not create it. And its name is outside
`GitHub-Actions-RunApp-*` on purpose: the apply role may re-trust any role under
that prefix, which would let a CI job hand itself the dumps. Nothing that runs
in CI can create, edit or re-trust `RunApp-restore`.

It trusts the `restore` GitHub Environment only, whose required reviewer
approves every run (`docs/backups.md`, "The restore workflow"). So the property
above reads: no CI role can read a backup, except the restore job, once per
approval. `permissions-check.sh` does not cover it: the plan role cannot
simulate a role outside its prefix, which is the same wall.

### Proving the policies

`infra/permissions-check.sh` asserts what each role can and cannot do via
`iam:SimulatePrincipalPolicy` — positive cases (the apply role can configure the
site bucket, update this distribution, manage the receipt rule) and the negative
ones that are security properties (no CI role can read a backup tarball; the
apply role cannot rewrite its own policy, delete a protected bucket, or touch
another distribution).

Simulation evaluates the policy that is **deployed**, not the one in the diff,
so `.github/workflows/terraform-permissions.yml` cannot usefully run on a pull
request — on a PR branch it would re-assert the live policy and pass regardless
of the change. It runs on `workflow_run` after the Terraform workflow completes
on `main` (the first moment the new policy exists), on a weekly cron to catch
drift from a local apply, and on demand. When you widen or narrow a policy,
extend the script in the same commit — a grant with no assertion is a grant
nobody is checking.

### Widening a CI policy needs a local apply

`DenySelfModification` means the apply role cannot write its own inline policy,
so **any PR that changes `terraform_roles.tf` merges green and then fails at
apply**. Run `terraform apply` from a workstation **on the branch, before
merging**: the merge then plans zero changes, the workflow skips apply
entirely, and `main` stays green. Applying after the merge instead means a
half-applied plan and a red default branch — the resources land, the two role
policies do not. This is the
intended blast radius for the thing that grants CI its permissions, not a bug
to route around — but it does mean a change that adds a resource *and* the
permission to manage it (the SES SMTP user, say) is a two-step deploy. The same
applies to the SES permissions boundary: `DenyBoundaryTampering` refuses any
new version of it, so editing what that user may do is a local apply too.

**A new `data` source is worse than a new resource**, and it is worth knowing
before you add one. A resource that needs a permission the live apply role
lacks fails at apply; a data source that needs a read the live *plan* role
lacks fails at **plan**, so every PR goes red — including PRs that have nothing
to do with the change — until the local apply lands the read. That is what
`data.aws_route53_zone.primary` did: `route53:ListHostedZones` reached the
policy in the same commit that first used it, which the deployed plan role did
not have yet. The order that avoids it is the same one as everywhere else here:
apply from the branch first, and the PR that follows is green.

### Bootstrapping

Both CI roles are declared in `terraform_roles.tf` but had to exist before CI
could assume them, so they were applied once from a workstation. Same
chicken-and-egg as the state bucket, one level up. Nothing special is needed to
maintain them now.

## What is managed

| Resource | Name | Purpose |
| --- | --- | --- |
| S3 bucket | `run-app-db-backups` | Daily database dumps from `db-backup.yml`. Private, versioned, SSE. |
| IAM role | `GitHub-Actions-RunApp-backup` | Assumed via OIDC by `db-backup.yml`. |
| IAM inline policy | `GitHubAction-RunApp-Backup` | Put/Delete on the bucket's objects, List on the bucket. No Get: uploads are verified from the listing. |
| IAM policy | `run-app-ci-role-boundary` | Permissions boundary on the deploy, preview and backup roles, and the condition the apply role's role-permission grant is gated on. |
| IAM role | `GitHub-Actions-RunApp-tf-plan` | Read-only role for `terraform plan` in CI. |
| IAM role | `GitHub-Actions-RunApp-tf-apply` | Scoped read/write role for `terraform apply` on `main`. |
| S3 bucket | `run.camboulive.solutions` | CloudFront origin for the built SPA. Private (OAC), world-readable only through CloudFront. Adopted. |
| CloudFront distribution | `E42OGU5IVYJ14` | Serves `run.camboulive.solutions`. Adopted. |
| CloudFront Function | `run-app-watch-page` | Viewer request on `/watch/*` and `/get`, viewer response on `/c/*` (restores `text/html` on card pages, `docs/share-link.md`). On `/watch/*` it serves every run link the static `watch.html`, so chat apps preview it as a live run (`docs/marketing.md`). Runs on run-link page loads, never on assets; the page itself is cached. |
| IAM role | `GitHub-Actions-RunApp-deploy` | Assumed by the deploy workflow to push the build and invalidate CloudFront. Adopted. |
| SES domain identity | `camboulive.solutions` | Verified sending/receiving identity, DKIM enabled. Adopted. |
| SES receipt rule set | `camboulive-solutions-inbound` | Active; the one rule (`forward-all`) writes inbound mail to S3 and invokes the forwarder Lambda. Adopted. |
| S3 bucket | `ses-inbound-camboulive-solutions` | Inbound mail landing zone, 30-day expiry on `inbound/`. Adopted. |
| SES domain identity | `mail.camboulive.solutions` | Sending identity for Supabase Auth mail, with a `bounce.mail.` custom MAIL FROM. |
| SES configuration set | `runapp-auth` | Default config set for the identity above: reputation metrics on, bounce-only suppression. |
| IAM user | `run-app-ses-smtp-auth` | Send-only SES credentials Supabase Auth signs in as over SMTP. Its access key is the SMTP username/password pair, made by hand (see below). |
| IAM policy | `run-app-ses-smtp-boundary` | Permissions boundary on that user, and the condition the apply role's user-creation grant is gated on. |
| Route 53 records | 3 DKIM CNAMEs, MAIL FROM MX + SPF, DMARC + `_report._dmarc` | Verification and alignment for the auth sending domain. The zone itself is a `data` source. |
| SES domain identity | `news.camboulive.solutions` | Sending identity for news mail (`ses_news.tf`, `docs/email.md`), with a `bounce.news.` custom MAIL FROM. Kept apart from auth mail so a campaign can't hurt password resets. No sending credential yet. |
| SES configuration set | `runapp-news` | Default config set for the news identity: reputation metrics on, bounce and complaint suppression. |
| Route 53 records | 3 DKIM CNAMEs, MAIL FROM MX + SPF, DMARC + `_report._dmarc` | The same set for the news sending domain. |
| Route 53 record | `camboulive.solutions` TXT | Apex TXT set, adopted: the SES SPF value plus the Google Search Console proof for the Domain property (`dns.tf`). |
| S3 bucket | `run-app-previews` | PR preview builds under `pr/<n>/`. Private (OAC), 60-day expiry as a net for missed cleanups. |
| CloudFront distribution | `previews.camboulive.solutions` | Serves PR previews on an origin of their own (`previews.tf`), so preview code never shares the live site's localStorage. Its id is the repo variable `PREVIEW_DISTRIBUTION_ID`. |
| ACM certificate | `previews.camboulive.solutions` | us-east-1, DNS-validated through the zone, with its validation and alias records. |
| S3 bucket | `run-app-admin` | Admin panel build. Private (OAC), no expiry. |
| CloudFront distribution | `admin.run.camboulive.solutions` | Serves the admin panel on its own origin (`admin.tf`). Its id is the repo variable `ADMIN_DISTRIBUTION_ID`. |
| ACM certificate | `admin.run.camboulive.solutions` | us-east-1, DNS-validated, with its validation and alias records. |
| CloudFront response headers policy | `run-app-admin-headers` | Full CSP, framing, HSTS, no-referrer and noindex for the admin panel. |

Three deliberate non-decisions worth knowing before you change them:

- **The backup bucket has no object-expiry lifecycle rule.** Retention belongs
  to the workflow, which always keeps the 7 most recent backups regardless of
  age (`MIN_KEEP`). A lifecycle rule cannot express that and would empty the
  bucket after a long run of failed jobs.
- **The GitHub OIDC provider is a `data` source, not a resource.** It is
  account-wide and shared with unrelated projects, so this configuration must
  not be able to destroy it.
- **The distribution's response headers policy belongs to `deploy.yml`, not to
  Terraform.** That workflow creates/updates the custom
  `run-app-security-headers` policy (clickjacking protection, which a `<meta>`
  CSP cannot set) and attaches it on every push to `main`. Two writers on one
  field is the failure mode to avoid, so
  `default_cache_behavior[0].response_headers_policy_id` is under
  `ignore_changes` here and the ID in `site.tf` is only a from-scratch initial
  value — it is **not** the AWS-managed `SecurityHeadersPolicy`. The
  `/watch/*` behavior reads the same policy by name (a `data` source), so it
  carries the same headers without becoming a second writer. Adopting the
  policy as an `aws_cloudfront_response_headers_policy` and dropping the
  workflow step would be a real improvement; the deploy role's scoped
  `GitHubAction-RunApp-Deploy-Headers` policy would then shrink with it.

Also deliberately unmanaged, referenced only by ARN/value where a resource
needs to point at them: the ACM certificate backing the CloudFront
distribution (DNS-validated certs need their validation records adopted too,
and nothing here needs to reissue or rotate it), the
`ses-forwarder-camboulive-solutions` Lambda and its role (not part of this
adoption's scope), the `runapp-notify` SES configuration set the contribution
notifier sends through (so do not read the `runapp-auth` set below as the only
one in the account), and most of the Route 53 records for the apex
itself (its MX and DKIM, the site's alias, the ACM validation records). The
zone is resolved as a `data` source, so this configuration can never destroy
it. The records it does manage are the auth sending domain's — added because
the DKIM tokens come off the identity resource, and hand-copying them is the
step that fails silently — and the apex TXT set (`dns.tf`).

That last one is **adopted, not created**, and the distinction is load-bearing:
the apex TXT already held the SPF value authorising SES to send for the domain,
and Route 53 stores every TXT value for one name in a single record. A second
resource for that name collides with the live one; a resource that omits the
SPF value silently unauthenticates the domain's mail. The `import` block is
what makes adding a value to that set safe. Any future apex TXT value goes into
the same `records` list, never a new resource.

## State

State lives at `s3://run-app-tfstate/run-app/terraform.tfstate`, with native S3
locking (`use_lockfile = true` — no DynamoDB table).

That bucket cannot be managed by Terraform, because it must exist before
`terraform init` can run. It was created once with the AWS CLI:

```bash
aws s3api create-bucket --bucket run-app-tfstate --region eu-west-1 \
  --create-bucket-configuration LocationConstraint=eu-west-1
aws s3api put-public-access-block --bucket run-app-tfstate \
  --public-access-block-configuration \
  'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true'
aws s3api put-bucket-versioning --bucket run-app-tfstate \
  --versioning-configuration Status=Enabled
aws s3api put-bucket-encryption --bucket run-app-tfstate \
  --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"},"BucketKeyEnabled":true}]}'
```

Versioning is on, so a corrupted state file can be rolled back to a previous
version.

**State holds one real secret**: the SES SMTP user's access key
(`ses_sending.tf`). That is a choice, not a constraint — `aws_iam_access_key`
takes a `pgp_key`, and with one set only the encrypted forms are stored — but a
PGP key is one more thing to hold, and the credential is pasted into the
Supabase dashboard by hand anyway. Everything else in there is bucket names and
role ARNs. The bucket is private, encrypted and versioned, which is
what makes that acceptable — keep it that way, and assume anything you add is
captured verbatim too.

## GitHub Actions secrets

`db-backup.yml` reads three secrets. Two come straight from the outputs here:

```bash
gh secret set BACKUP_S3_BUCKET    --body "$(terraform output -raw backup_bucket)"
gh secret set AWS_BACKUP_ROLE_ARN --body "$(terraform output -raw backup_role_arn)"
```

The third, `SUPABASE_DB_URL`, is deliberately **not** in Terraform. It carries
the database password, and Terraform state records resource attributes
verbatim, so putting it here would write the credential in plaintext into the
state bucket. It is strictly worse than a GitHub secret, which is encrypted at
rest and never printed. The Supabase provider could not supply it anyway: its
`supabase_pooler` data source returns the connection string with a
`[YOUR-PASSWORD]` placeholder, and no resource or data source can read or
rotate the password.

Build it by hand instead, connecting as the read-only `db_backup` role (created
by `supabase/migrations/20260726120000_db_backup_role.sql`, not as `postgres`).
The host and port come from the Supabase dashboard, Connect → **Session
pooler**; use the pooler host, not `db.<ref>.supabase.co`, which is IPv6-only
while GitHub runners are IPv4-only. Full procedure in `../docs/backups.md`.

## OIDC trust

Every role is assumed from GitHub Actions via the account's OIDC provider, with
an exact (`StringEquals`) match on the token's `sub`. Things that are easy to
get wrong:

- GitHub mints it in the **ID-suffixed format**
  `repo:theodiablo@8282971/running-coach@1261827846:...` even though the OIDC
  customization API reports `use_default: true`. A trust condition on the plain
  `repo:owner/name:*` form alone does not match. Both are allowed here.
- **The roles that write to production trust one GitHub Environment each**, not
  `ref:refs/heads/main`: deploy trusts `environment:production`, backup
  `environment:backup`, tf-apply `environment:terraform-apply`. Every job on
  `main` mints the same `ref:refs/heads/main` subject, so trusting it let any of
  them, an npm install script included, assume all three. A job's subject
  becomes `environment:<name>` when it declares `environment:`.
- **Each environment's deployment-branch rule must allow `main` only**
  (Settings → Environments → the environment → Deployment branches and tags →
  Selected → `main`). Without it, any branch could declare the environment and
  assume its role. GitHub creates an environment the first time a job names
  it, with no rule, so create all three with the rule **before** the trust
  change is applied. A required reviewer on `terraform-apply` is optional.
- tf-plan and the preview role still trust `pull_request` and `main`: plan is
  read-only (and `terraform-permissions.yml` runs on `main`), and a
  `workflow_dispatch` of `deploy-pr.yml` carries `main`'s identity.
- Dispatching a deploy or backup from a topic branch now fails at the
  environment's branch rule, which is the point.
- Secrets only one of those jobs needs belong in that environment's secrets,
  not the repo's, where any same-repo PR workflow can read them:
  `SUPABASE_DB_URL` (the read-everything `db_backup` login) in `backup`. The
  Supabase Management API tokens follow the same rule, in their own
  `supabase-*` environments (`docs/release.md`, "Supabase access tokens").

If an assume-role call fails, decode the real token claims rather than guessing:
add a throwaway workflow that curls
`$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com` and prints `sub`.

## Moving previews off the production origin

Previews used to live under `pr/` in the site bucket, on the production origin,
where a preview's JavaScript shares the live site's localStorage (Supabase
session, offline state). `previews.tf` gives them their own origin; switching
over:

1. `gh variable set PREVIEW_DISTRIBUTION_ID --body "$(terraform output -raw preview_distribution_id)"`.
   `deploy-pr.yml` then builds to `run-app-previews` and links
   `https://previews.camboulive.solutions/pr/<n>/index.html`.
2. Add `https://previews.camboulive.solutions/**` to Supabase Auth's redirect
   allow-list and the domain to the MapTiler key's allowed origins, or sign-in
   and maps fail on previews.
3. Delete what is left on the production origin:
   `aws s3 rm s3://run.camboulive.solutions/pr/ --recursive`. Nothing else ever
   will: `deploy.yml` syncs with `--exclude "pr/*"` and the site bucket has no
   expiry.
4. In a follow-up PR, drop the three `Legacy*` statements from `preview_role.tf`
   and the site ARNs the boundary keeps only for them, and `--exclude "pr/*"`
   from `deploy.yml`. Until then the preview role, which any same-repo PR can
   assume, can still write to the production origin's `pr/`.

The previews origin has no SPA fallback: a bare `/pr/<n>/` or a deep link is a
403, so previews are entered at their `index.html`, and auth redirects return
there too (`webAuthRedirect`, `src/utils/authCallback.ts`). That is why the
allow-list entry needs the `/**` glob: an exact `previews.camboulive.solutions/`
doesn't match `/pr/<n>/index.html`, and GoTrue falls back to the Site URL.

## Admin panel site

`admin.tf` hosts the maintainer panel; `deploy.yml` publishes `dist-admin/` to
it, skipping that while `ADMIN_DISTRIBUTION_ID` is unset. Going live:

1. `terraform apply` from a workstation on the branch, before merging: it changes
   `terraform_roles.tf` and the role boundary (above). Set
   `TF_VAR_supabase_project_ref` to the production ref first: the panel's
   Content-Security-Policy is built from it.
2. Merge, then
   `gh variable set ADMIN_DISTRIBUTION_ID --body "$(terraform output -raw admin_distribution_id)"`
   and re-run the Deploy workflow: the admin jobs are skipped while the variable
   is unset.

The rest is in `../docs/admin-panel.md`.

## Rotating the SMTP credentials

The SES user's access key is the Supabase Auth SMTP credential, and it is
deliberately **not** in Terraform (`removed` in `ses_sending.tf`): a managed key
writes its secret into state, which the plan role, assumable from any same-repo
pull request, can read. The user, its policy and its boundary stay managed;
only the key is made by hand, the same exception as `SUPABASE_DB_URL` above.
The apply role can neither mint nor delete one, so removing the user is a local
apply.

```bash
aws iam create-access-key --user-name run-app-ses-smtp-auth > key.json
jq -r .AccessKey.SecretAccessKey key.json | python3 -I infra/ses-smtp-password.py eu-west-1
```

Put the access key id (username) and that output (password; the raw secret will
not authenticate) into Supabase → Authentication → Emails → SMTP Settings, send
a real password reset, then delete the old key
(`aws iam delete-access-key --user-name run-app-ses-smtp-auth --access-key-id <old>`)
and `key.json`. A key Terraform once managed sits in earlier versions of the
state object, so rotate it rather than trusting it was never read.

## Adopting existing resources

Resources created before Terraform are adopted with `import` blocks, never by
hand-writing config and hoping it matches:

```hcl
import {
  to = aws_s3_bucket.site
  id = "run.camboulive.solutions"
}
```

```bash
terraform plan -generate-config-out=generated.tf   # writes the HCL for you
# fold generated.tf into the real files, then:
terraform plan                                     # iterate until "No changes"
```

**Do not apply until the plan is empty.** An empty plan is the proof that the
config matches what is live; applying before that point rewrites live resources
to match whatever the config happens to say. That matters most for the deploy
role and the CloudFront distribution, which are in the path of every push to
`main`.

The site bucket (`site.tf`), CloudFront distribution, the
`GitHub-Actions-RunApp-deploy` role and its policies (`deploy_role.tf`), and
the SES domain identity/receipt rule/inbound bucket (`ses.tf`) were adopted
this way. Two things worth knowing if you touch them again:

- Adopting them required temporarily granting the local workstation IAM user
  a handful of read-only SES actions (`ses:DescribeReceiptRule`,
  `ses:ListTagsForResource`) and, once importing began writing tags,
  `ses:TagResource`/`ses:UntagResource` — CI's `tf-plan`/`tf-apply` roles
  already had the read actions via the wildcard `ReadAdoptionTargets`
  statement, but a workstation user doing the import needs them too.
- `terraform plan -generate-config-out` produced an invalid
  `aws_s3_bucket_lifecycle_configuration` block for the SES inbound bucket
  (both `days` and `expired_object_delete_marker` set on the same
  `expiration` block, which the provider rejects) — fixed by hand when
  folding the generated config into `ses.tf`.
- The site bucket and the CloudFront distribution both carry
  `lifecycle { prevent_destroy = true }`, same reasoning as the backup
  bucket: they are in the path of every push to `main`.

## Related

- `../.github/workflows/db-backup.yml` — the job these resources exist for.
- `../docs/backups.md` — what the backup contains and how to restore it.
