# The one role that can READ a database backup, for db-restore.yml.
#
# A root of its own, applied from a workstation only: CI never plans or applies
# this directory (terraform.yml works in infra/). Kept out of infra/ on purpose:
#   - the CI role boundary (../role_boundary.tf) has no s3:GetObject on the
#     backups, so the apply role could not create this role anyway;
#   - the name sits outside `GitHub-Actions-RunApp-*`, the prefix the apply role
#     may re-trust (ManageProjectRoles), so nothing that runs in CI can change
#     who may assume it.
# The dumps hold every runner's health data. See ../README.md ("The restore role").

terraform {
  required_version = "~> 1.17"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  backend "s3" {
    bucket       = "run-app-tfstate"
    key          = "run-app/restore.tfstate"
    region       = "eu-west-1"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = "eu-west-1"

  default_tags {
    tags = {
      Project   = "running-coach"
      ManagedBy = "terraform-local"
      Repo      = "theodiablo/running-coach"
    }
  }
}

variable "backup_bucket_name" {
  description = "The private bucket db-backup.yml writes to."
  type        = string
  default     = "run-app-db-backups"
}

# Both subject formats, as in ../variables.tf (github_repo_immutable).
variable "github_repos" {
  description = "OIDC subject prefixes of the repository whose restore environment may assume the role."
  type        = list(string)
  default     = ["theodiablo/running-coach", "theodiablo@8282971/running-coach@1261827846"]
}

data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

data "aws_iam_policy_document" "assume" {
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

    # The restore environment only: its required reviewer is the gate on every run.
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [for repo in var.github_repos : "repo:${repo}:environment:restore"]
    }
  }
}

resource "aws_iam_role" "restore" {
  name = "RunApp-restore"

  # Plain ASCII: IAM rejects an em dash in a description.
  description          = "OIDC role for db-restore.yml: reads database dumps in ${var.backup_bucket_name}. Local apply only."
  assume_role_policy   = data.aws_iam_policy_document.assume.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "restore" {
  statement {
    sid       = "ReadBackups"
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["arn:aws:s3:::${var.backup_bucket_name}/supabase/*"]
  }

  statement {
    sid       = "ListBackups"
    effect    = "Allow"
    actions   = ["s3:ListBucket"]
    resources = ["arn:aws:s3:::${var.backup_bucket_name}"]
  }
}

resource "aws_iam_role_policy" "restore" {
  name   = "RunApp-Restore"
  role   = aws_iam_role.restore.id
  policy = data.aws_iam_policy_document.restore.json
}

output "restore_role_arn" {
  description = "Set as the AWS_RESTORE_ROLE_ARN secret of the restore environment."
  value       = aws_iam_role.restore.arn
}
