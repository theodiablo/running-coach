# OIDC roles for the Terraform CI workflow (.github/workflows/terraform.yml).
#
# Two roles, not one, because plan and apply have very different blast radii:
#
#   tf-plan   read-only, assumable from pull requests. Cannot write anything,
#             so a plan rendered from an untrusted branch cannot change AWS.
#   tf-apply  read/write, assumable only from the default branch.
#
# These are the one bootstrap wrinkle in the setup: they must exist before CI
# can assume them, so they were applied once from a workstation. After that they
# are managed here like everything else.

locals {
  account_id     = data.aws_caller_identity.current.account_id
  state_bucket   = "run-app-tfstate"
  state_key      = "run-app/terraform.tfstate"
  tf_plan_role   = "GitHub-Actions-RunApp-tf-plan"
  tf_apply_role  = "GitHub-Actions-RunApp-tf-apply"
  tf_plan_arn    = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/GitHub-Actions-RunApp-tf-plan"
  tf_apply_arn   = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/GitHub-Actions-RunApp-tf-apply"
  managed_prefix = "GitHub-Actions-RunApp-"
}

data "aws_caller_identity" "current" {}

# Both repo subject formats, for the reason documented on github_repo_immutable.
# Also used by the deploy, preview and backup roles.
#
# The roles that can write to production are each pinned to one GitHub
# Environment, not to `ref:refs/heads/main`: every job on main mints that one
# subject, so trusting it let any of them (an npm install script included)
# assume all three. Each environment's deployment-branch rule must allow `main`
# only, or any branch could claim it; see infra/README.md.
locals {
  oidc_subjects = {
    for scope, suffixes in {
      # Pull requests get `:pull_request`, not a branch ref. Fork PRs never
      # receive an id-token in the first place, so this cannot be used to plan
      # from an untrusted fork. main is terraform-permissions.yml.
      plan   = ["pull_request", "ref:refs/heads/main"]
      apply  = ["environment:terraform-apply"]
      deploy = ["environment:production"]
      backup = ["environment:backup"]
      # main too: a workflow_dispatch of deploy-pr.yml carries main's identity.
      preview = ["pull_request", "ref:refs/heads/main"]
      } : scope => flatten([
        for repo in [var.github_repo, var.github_repo_immutable] : [
          for suffix in suffixes : "repo:${repo}:${suffix}"
        ]
    ])
  }
}

data "aws_iam_policy_document" "tf_plan_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [data.aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = local.oidc_subjects.plan
    }
  }
}

data "aws_iam_policy_document" "tf_apply_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [data.aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = local.oidc_subjects.apply
    }
  }
}

# ---------------------------------------------------------------------------
# Read-only policy, shared by both roles
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "tf_read" {
  statement {
    sid     = "ReadState"
    effect  = "Allow"
    actions = ["s3:GetObject"]
    resources = [
      "arn:aws:s3:::${local.state_bucket}/${local.state_key}",
      # Terraform reads the lock object back in order to release it. Without
      # this, an otherwise successful run ends with "Error releasing the state
      # lock" and leaves a stale lock that blocks every later run.
      "arn:aws:s3:::${local.state_bucket}/${local.state_key}.tflock",
    ]
  }

  # Bucket configuration only. Note the resources are bucket ARNs, never
  # `bucket/*`, so neither role can read the contents of a backup tarball —
  # which is the whole reason the backup bucket is private in the first place.
  # This project's buckets only: ListBucket on `*` would list other projects'.
  statement {
    sid    = "ReadBucketConfiguration"
    effect = "Allow"
    actions = [
      "s3:GetAccelerateConfiguration",
      "s3:GetBucketAcl",
      "s3:GetBucketCORS",
      "s3:GetBucketLocation",
      "s3:GetBucketLogging",
      "s3:GetBucketNotification",
      "s3:GetBucketObjectLockConfiguration",
      "s3:GetBucketOwnershipControls",
      "s3:GetBucketPolicy",
      "s3:GetBucketPublicAccessBlock",
      "s3:GetBucketRequestPayment",
      "s3:GetBucketTagging",
      "s3:GetBucketVersioning",
      "s3:GetBucketWebsite",
      "s3:GetEncryptionConfiguration",
      "s3:GetLifecycleConfiguration",
      "s3:GetReplicationConfiguration",
      "s3:ListBucket",
    ]
    resources = [
      "arn:aws:s3:::run-app-*",
      "arn:aws:s3:::${local.site_bucket_name}",
      "arn:aws:s3:::${local.ses_inbound_bucket}",
    ]
  }

  statement {
    sid    = "ReadIam"
    effect = "Allow"
    actions = [
      "iam:GetOpenIDConnectProvider",
      "iam:GetPolicy",
      "iam:GetPolicyVersion",
      "iam:GetRole",
      "iam:GetRolePolicy",
      # The SES SMTP user (ses_sending.tf) is refreshed on every plan.
      "iam:GetUser",
      "iam:GetUserPolicy",
      "iam:ListAccessKeys",
      "iam:ListAttachedRolePolicies",
      "iam:ListAttachedUserPolicies",
      "iam:ListGroupsForUser",
      "iam:ListInstanceProfilesForRole",
      # The aws_iam_openid_connect_provider data source resolves the provider by
      # URL, not by ARN, so it enumerates before it can Get. Without List, every
      # plan fails at the data source with AccessDenied.
      "iam:ListOpenIDConnectProviders",
      "iam:ListPolicyTags",
      "iam:ListPolicyVersions",
      "iam:ListRolePolicies",
      "iam:ListRoleTags",
      "iam:ListUserPolicies",
      "iam:ListUserTags",
      # For infra/permissions-check.sh: proves the write policy without
      # performing any write, so a policy bug is caught before it depends on a
      # merge to main to surface.
      "iam:SimulatePrincipalPolicy",
    ]
    resources = ["*"]
  }

  # Read-only ahead of the adoption of the site bucket, CloudFront and SES, so
  # that plans covering them work without another policy change. Route 53 reads
  # are here rather than scoped because the zone is resolved by a data source,
  # which enumerates by DNS name before it has an id to Get.
  statement {
    sid    = "ReadAdoptionTargets"
    effect = "Allow"
    actions = [
      "cloudfront:Get*",
      "cloudfront:List*",
      # Refreshing a CloudFront Function; not covered by Get*/List*.
      "cloudfront:DescribeFunction",
      "route53:GetChange",
      "route53:GetHostedZone",
      "route53:ListHostedZones",
      "route53:ListHostedZonesByName",
      "route53:ListResourceRecordSets",
      "route53:ListTagsForResource",
      "ses:Describe*",
      "ses:Get*",
      "ses:List*",
      # The previews certificate (previews.tf).
      "acm:DescribeCertificate",
      "acm:ListCertificates",
      "acm:ListTagsForCertificate",
    ]
    resources = ["*"]
  }

  # ses:Get*/List* above would otherwise reach the suppression list and contact
  # lists, which hold users' email addresses. Terraform reads neither, and the
  # plan role is assumable from any same-repo pull request.
  statement {
    sid    = "DenyRecipientAddresses"
    effect = "Deny"
    actions = [
      "ses:GetSuppressedDestination",
      "ses:ListSuppressedDestinations",
      "ses:GetContact",
      "ses:ListContacts",
      "ses:GetExportJob",
      "ses:ListExportJobs",
      "ses:GetImportJob",
      "ses:ListImportJobs",
      # Sent messages' destinations, and the deliverability dashboard's.
      "ses:GetMessageInsights",
      "ses:GetDomainDeliverabilityCampaign",
      "ses:ListDomainDeliverabilityCampaigns",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role" "tf_plan" {
  name               = local.tf_plan_role
  description        = "Read-only OIDC role for terraform plan in CI. Cannot write to AWS."
  assume_role_policy = data.aws_iam_policy_document.tf_plan_assume.json
}

resource "aws_iam_role_policy" "tf_plan" {
  name   = "TerraformPlanRead"
  role   = aws_iam_role.tf_plan.id
  policy = data.aws_iam_policy_document.tf_read.json
}

# ---------------------------------------------------------------------------
# Apply policy: everything above, plus scoped writes and explicit guardrails
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "tf_apply" {
  source_policy_documents = [data.aws_iam_policy_document.tf_read.json]

  statement {
    sid     = "WriteState"
    effect  = "Allow"
    actions = ["s3:PutObject", "s3:DeleteObject"]
    resources = [
      "arn:aws:s3:::${local.state_bucket}/${local.state_key}",
      "arn:aws:s3:::${local.state_bucket}/${local.state_key}.tflock",
    ]
  }

  # Bucket management is confined to this project's naming prefix, plus the
  # two adopted buckets that predate the run-app-* convention (the site
  # bucket and the SES inbound bucket), so the role cannot touch the buckets
  # belonging to unrelated projects in this account.
  statement {
    sid    = "ManageProjectBuckets"
    effect = "Allow"
    actions = [
      "s3:CreateBucket",
      "s3:DeleteBucket",
      "s3:DeleteBucketPolicy",
      # Removing a website configuration is its own action (unlike CORS or
      # lifecycle, whose DELETE maps back to the matching Put*).
      "s3:DeleteBucketWebsite",
      "s3:PutAccelerateConfiguration",
      "s3:PutBucketAcl",
      "s3:PutBucketCORS",
      "s3:PutBucketLogging",
      "s3:PutBucketNotification",
      "s3:PutBucketObjectLockConfiguration",
      "s3:PutBucketOwnershipControls",
      "s3:PutBucketPolicy",
      "s3:PutBucketPublicAccessBlock",
      "s3:PutBucketRequestPayment",
      "s3:PutBucketTagging",
      "s3:PutBucketVersioning",
      "s3:PutBucketWebsite",
      "s3:PutEncryptionConfiguration",
      "s3:PutLifecycleConfiguration",
      "s3:PutReplicationConfiguration",
    ]
    resources = [
      "arn:aws:s3:::run-app-*",
      "arn:aws:s3:::${local.site_bucket_name}",
      "arn:aws:s3:::${local.ses_inbound_bucket}",
    ]
  }

  # Distributions DO take resource-level ARNs, so the two actions that can
  # break or delete a live site are pinned to this project's distributions. The
  # cost is that adding another distribution means widening this list first —
  # and because of DenySelfModification, from a workstation.
  statement {
    sid    = "ManageSiteDistribution"
    effect = "Allow"
    actions = [
      "cloudfront:UpdateDistribution",
      "cloudfront:DeleteDistribution",
    ]
    resources = [
      aws_cloudfront_distribution.site.arn,
      aws_cloudfront_distribution.previews.arn,
      aws_cloudfront_distribution.admin.arn,
    ]
  }

  # The admin panel's headers policy (admin.tf). The site's is deploy.yml's.
  statement {
    sid    = "ManageAdminHeadersPolicy"
    effect = "Allow"
    actions = [
      "cloudfront:UpdateResponseHeadersPolicy",
      "cloudfront:DeleteResponseHeadersPolicy",
    ]
    resources = [aws_cloudfront_response_headers_policy.admin.arn]
  }

  # The previews and admin certificates. RequestCertificate has no ARN yet.
  statement {
    sid    = "ManageCertificates"
    effect = "Allow"
    actions = [
      "acm:RequestCertificate",
      "acm:DeleteCertificate",
      "acm:AddTagsToCertificate",
      "acm:RemoveTagsFromCertificate",
    ]
    resources = ["*"]
  }

  # Everything but the create takes a function ARN, so it is pinned to the one
  # function site.tf manages. CreateFunction has no resource type (ManageCloudFront).
  statement {
    sid    = "ManageWatchPageFunction"
    effect = "Allow"
    actions = [
      "cloudfront:UpdateFunction",
      "cloudfront:PublishFunction",
      "cloudfront:DeleteFunction",
      "cloudfront:DescribeFunction",
    ]
    resources = ["arn:aws:cloudfront::${local.account_id}:function/${local.watch_function_name}"]
  }

  # The rest genuinely cannot be scoped: a create has no ARN yet, and origin
  # access controls have no IAM resource type at all. Tagging stays on "*"
  # because default_tags applies it to every CloudFront resource kind, and it
  # is not destructive.
  statement {
    sid    = "ManageCloudFront"
    effect = "Allow"
    actions = [
      "cloudfront:CreateDistribution",
      "cloudfront:CreateFunction",
      "cloudfront:CreateOriginAccessControl",
      "cloudfront:CreateResponseHeadersPolicy",
      "cloudfront:UpdateOriginAccessControl",
      "cloudfront:DeleteOriginAccessControl",
      "cloudfront:TagResource",
      "cloudfront:UntagResource",
    ]
    resources = ["*"]
  }

  # Same reasoning as CloudFront: SES's write actions don't take a
  # resource-scoped ARN either.
  statement {
    sid    = "ManageSes"
    effect = "Allow"
    actions = [
      "ses:CreateConfigurationSet",
      "ses:DeleteConfigurationSet",
      "ses:PutConfigurationSetDeliveryOptions",
      "ses:PutConfigurationSetReputationOptions",
      "ses:PutConfigurationSetSendingOptions",
      "ses:PutConfigurationSetSuppressionOptions",
      "ses:PutConfigurationSetTrackingOptions",
      "ses:CreateEmailIdentity",
      "ses:DeleteEmailIdentity",
      "ses:PutEmailIdentityConfigurationSetAttributes",
      "ses:PutEmailIdentityDkimSigningAttributes",
      "ses:PutEmailIdentityMailFromAttributes",
      "ses:TagResource",
      "ses:UntagResource",
      "ses:CreateReceiptRuleSet",
      "ses:DeleteReceiptRuleSet",
      "ses:CreateReceiptRule",
      "ses:UpdateReceiptRule",
      "ses:DeleteReceiptRule",
      "ses:ReorderReceiptRuleSet",
      "ses:SetActiveReceiptRuleSet",
    ]
    resources = ["*"]
  }

  # The send-only SMTP user Supabase Auth signs in as (ses_sending.tf), and the
  # permissions boundary that caps it. Scoped to its own name prefix, and
  # deliberately without iam:AttachUserPolicy — a user's permissions can only
  # ever be the inline policy Terraform writes, intersected with the boundary.
  # No access-key actions: the key is made by hand so its secret never enters
  # state (infra/README.md), and CI must not be able to mint or delete the live
  # one. Removing the user is therefore a local apply.
  statement {
    sid    = "ManageProjectSesUser"
    effect = "Allow"
    actions = [
      "iam:DeleteUser",
      "iam:DeleteUserPolicy",
      "iam:TagUser",
      "iam:UntagUser",
    ]
    resources = ["arn:aws:iam::${local.account_id}:user/system/${local.managed_user_prefix}*"]
  }

  # Creating a user, and writing what it may do, are the two actions that could
  # turn this role into an administrative one: an inline policy has no ceiling
  # of its own, and an access key on such a user is a durable credential usable
  # from anywhere, long after the OIDC role that minted it is gone. Both are
  # therefore allowed ONLY against a principal carrying the send-only boundary,
  # which the boundary Deny below keeps honest. This is AWS's own delegation
  # pattern, and it is what makes the grant above safe to hand to CI.
  statement {
    sid    = "ManageProjectSesUserPermissions"
    effect = "Allow"
    actions = [
      "iam:CreateUser",
      "iam:PutUserPermissionsBoundary",
      "iam:PutUserPolicy",
    ]
    resources = ["arn:aws:iam::${local.account_id}:user/system/${local.managed_user_prefix}*"]

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [local.ses_smtp_boundary_arn]
    }
  }

  # The boundary policy itself. Creating it is in scope (a from-scratch apply
  # has to); changing or deleting it afterwards is denied below, since a
  # boundary this role could rewrite would not be a boundary.
  statement {
    sid    = "ManageProjectPolicies"
    effect = "Allow"
    actions = [
      "iam:CreatePolicy",
      "iam:CreatePolicyVersion",
      "iam:DeletePolicy",
      "iam:DeletePolicyVersion",
      "iam:TagPolicy",
      "iam:UntagPolicy",
    ]
    resources = ["arn:aws:iam::${local.account_id}:policy/${local.managed_user_prefix}*"]
  }

  # The auth identity's DNS records (ses_sending.tf). Route 53 scopes writes to
  # a hosted zone, never to individual records, so this grant covers every
  # record in the zone — including the apex MX that receives mail and the alias
  # that serves the live site. Terraform touches only what it declares, so the
  # exposure is a future bug in this configuration rather than a standing
  # capability; pinning it to the one zone is as far as IAM can narrow it.
  statement {
    sid       = "ManageAuthMailDns"
    effect    = "Allow"
    actions   = ["route53:ChangeResourceRecordSets"]
    resources = [data.aws_route53_zone.primary.arn]
  }

  statement {
    sid    = "ManageProjectRoles"
    effect = "Allow"
    actions = [
      "iam:DeleteRole",
      "iam:TagRole",
      "iam:UntagRole",
      "iam:UpdateAssumeRolePolicy",
      "iam:UpdateRole",
    ]
    resources = ["arn:aws:iam::${local.account_id}:role/${local.managed_prefix}*"]
  }

  # What a role may DO is writable only on a role carrying the CI role boundary
  # (role_boundary.tf), the same delegation pattern as the SES user: without it,
  # this role could mint a prefixed role with an `Action: *` policy.
  statement {
    sid    = "ManageProjectRolePermissions"
    effect = "Allow"
    actions = [
      "iam:AttachRolePolicy",
      "iam:CreateRole",
      "iam:DeleteRolePolicy",
      "iam:DetachRolePolicy",
      "iam:PutRolePermissionsBoundary",
      "iam:PutRolePolicy",
    ]
    resources = ["arn:aws:iam::${local.account_id}:role/${local.managed_prefix}*"]

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [local.role_boundary_arn]
    }
  }

  # --- Guardrails -----------------------------------------------------------
  #
  # IAM write access is inherently close to admin: a role that can create roles
  # and attach policies can usually escalate. These Denys close the obvious
  # paths. They are not a proof of containment, and that trade-off is recorded
  # in infra/README.md.

  # Without this, the apply role could rewrite its own policy (its name matches
  # the managed prefix) and grant itself anything.
  #
  # Mutating actions ONLY. Terraform manages both of these roles, so it reads
  # them on every refresh; denying `iam:*` here denied iam:GetRole and made
  # every plan fail before it produced any output.
  #
  # The consequence is deliberate: a change to either CI role's own definition
  # cannot be applied by CI, and needs a local apply with real credentials. That
  # is the correct blast radius for "the thing that grants CI its permissions",
  # but it does mean such a PR merges green and then fails at apply.
  statement {
    sid    = "DenySelfModification"
    effect = "Deny"
    actions = [
      "iam:AttachRolePolicy",
      "iam:CreateRole",
      "iam:DeleteRole",
      "iam:DeleteRolePolicy",
      "iam:DetachRolePolicy",
      "iam:PutRolePermissionsBoundary",
      "iam:PutRolePolicy",
      "iam:TagRole",
      "iam:UntagRole",
      "iam:UpdateAssumeRolePolicy",
      "iam:UpdateRole",
    ]
    resources = [local.tf_plan_arn, local.tf_apply_arn]
  }

  # Blocks the other obvious route: mint a new prefixed role and hand it an
  # AWS-managed admin policy.
  statement {
    sid       = "DenyPrivilegedManagedPolicies"
    effect    = "Deny"
    actions   = ["iam:AttachRolePolicy", "iam:AttachUserPolicy"]
    resources = ["*"]

    condition {
      test     = "ArnLike"
      variable = "iam:PolicyARN"
      values = [
        "arn:aws:iam::aws:policy/AdministratorAccess",
        "arn:aws:iam::aws:policy/IAMFullAccess",
        "arn:aws:iam::aws:policy/PowerUserAccess",
      ]
    }
  }

  # Without this, ManageProjectPolicies would let the apply role publish a new
  # version of the very boundary that caps the users it can create, and the
  # containment above would be decorative. Same shape and same consequence as
  # DenySelfModification: changing the boundary needs a local apply.
  statement {
    sid    = "DenyBoundaryTampering"
    effect = "Deny"
    actions = [
      "iam:CreatePolicyVersion",
      "iam:DeletePolicy",
      "iam:DeletePolicyVersion",
      "iam:SetDefaultPolicyVersion",
    ]
    resources = [local.ses_smtp_boundary_arn, local.role_boundary_arn]
  }

  # Removing a role's boundary would lift the cap above in one call.
  statement {
    sid       = "DenyRoleBoundaryRemoval"
    effect    = "Deny"
    actions   = ["iam:DeleteRolePermissionsBoundary"]
    resources = ["*"]
  }

  # The state (which can hold secrets) and the backups (users' health data):
  # anything that could expose, replicate or quietly expire either is a local
  # apply. ManageProjectBuckets covers them only because they match run-app-*.
  statement {
    sid    = "DenyDataBucketReconfiguration"
    effect = "Deny"
    actions = [
      "s3:DeleteBucketPolicy",
      "s3:PutBucketAcl",
      "s3:PutBucketOwnershipControls",
      "s3:PutBucketPolicy",
      "s3:PutBucketPublicAccessBlock",
      "s3:PutBucketVersioning",
      "s3:PutEncryptionConfiguration",
      "s3:PutLifecycleConfiguration",
      "s3:PutReplicationConfiguration",
    ]
    resources = [
      "arn:aws:s3:::${local.state_bucket}",
      aws_s3_bucket.backups.arn,
    ]
  }

  # Deleting any of these is unrecoverable in a way an apply should never be
  # able to do on its own: the state bucket (matches run-app-*, and losing it
  # strands every resource Terraform manages), the live CloudFront origin, and
  # the landing zone for inbound mail. The site bucket carries prevent_destroy
  # too, but that is a plan-time guard in this repo — this one holds even if the
  # config says otherwise. Removing either adopted bucket therefore needs a
  # local apply, which is the right ceremony for it.
  statement {
    sid     = "DenyProtectedBucketDeletion"
    effect  = "Deny"
    actions = ["s3:DeleteBucket"]
    resources = [
      "arn:aws:s3:::${local.state_bucket}",
      "arn:aws:s3:::${local.site_bucket_name}",
      "arn:aws:s3:::${local.ses_inbound_bucket}",
    ]
  }
}

resource "aws_iam_role" "tf_apply" {
  name               = local.tf_apply_role
  description        = "OIDC role for terraform apply in CI, restricted to the default branch."
  assume_role_policy = data.aws_iam_policy_document.tf_apply_assume.json
}

resource "aws_iam_role_policy" "tf_apply" {
  name   = "TerraformApply"
  role   = aws_iam_role.tf_apply.id
  policy = data.aws_iam_policy_document.tf_apply.json
}
