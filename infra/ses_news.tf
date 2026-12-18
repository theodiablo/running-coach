# Outbound news mail (a feature announcement, sent rarely), on its own identity
# and configuration set so a campaign's bounces and complaints can never touch
# the reputation auth mail (ses_sending.tf) depends on. Production access is per
# account and region, so this identity only needs its DKIM records to verify.
# No sending credential here yet: docs/email.md.

locals {
  ses_news_domain    = "news.${local.ses_domain}"
  ses_news_mail_from = "bounce.news.${local.ses_domain}"
  ses_news_config    = "runapp-news"
}

resource "aws_sesv2_configuration_set" "news" {
  configuration_set_name = local.ses_news_config

  delivery_options {
    tls_policy = "OPTIONAL"
  }

  reputation_options {
    reputation_metrics_enabled = true
  }

  sending_options {
    sending_enabled = true
  }

  suppression_options {
    # Unlike auth mail, a complaint here must stop all further news to that
    # address: news is optional, a password reset is not.
    suppressed_reasons = ["BOUNCE", "COMPLAINT"]
  }
}

resource "aws_sesv2_email_identity" "news" {
  email_identity         = local.ses_news_domain
  configuration_set_name = aws_sesv2_configuration_set.news.configuration_set_name

  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }
}

resource "aws_sesv2_email_identity_mail_from_attributes" "news" {
  email_identity = aws_sesv2_email_identity.news.email_identity

  mail_from_domain       = local.ses_news_mail_from
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"
}

# --- DNS: same shape and reasoning as the auth identity's (ses_sending.tf) ---

resource "aws_route53_record" "news_dkim" {
  count = 3

  zone_id = data.aws_route53_zone.primary.zone_id
  name    = "${aws_sesv2_email_identity.news.dkim_signing_attributes[0].tokens[count.index]}._domainkey.${local.ses_news_domain}"
  type    = "CNAME"
  ttl     = 300
  records = ["${aws_sesv2_email_identity.news.dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}

resource "aws_route53_record" "news_mail_from_mx" {
  zone_id = data.aws_route53_zone.primary.zone_id
  name    = local.ses_news_mail_from
  type    = "MX"
  ttl     = 300
  records = ["10 feedback-smtp.${var.aws_region}.amazonses.com"]
}

resource "aws_route53_record" "news_mail_from_spf" {
  zone_id = data.aws_route53_zone.primary.zone_id
  name    = local.ses_news_mail_from
  type    = "TXT"
  ttl     = 300
  records = ["v=spf1 include:amazonses.com ~all"]
}

resource "aws_route53_record" "news_dmarc" {
  zone_id = data.aws_route53_zone.primary.zone_id
  name    = "_dmarc.${local.ses_news_domain}"
  type    = "TXT"
  ttl     = 300
  records = ["v=DMARC1; p=none; rua=mailto:postmaster@${local.ses_domain}"]
}

resource "aws_route53_record" "news_dmarc_report_auth" {
  zone_id = data.aws_route53_zone.primary.zone_id
  name    = "${local.ses_news_domain}._report._dmarc.${local.ses_domain}"
  type    = "TXT"
  ttl     = 300
  records = ["v=DMARC1"]
}
