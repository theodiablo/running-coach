# The maintainer admin panel (docs/admin-panel.md), on an origin of its own so it
# shares no localStorage with the runner app. deploy.yml publishes it once the repo
# variable ADMIN_DISTRIBUTION_ID is set (output admin_distribution_id).

locals {
  admin_domain      = "admin.${local.site_bucket_name}"
  admin_bucket_name = "run-app-admin"
}

resource "aws_s3_bucket" "admin" {
  bucket = local.admin_bucket_name
}

resource "aws_s3_bucket_ownership_controls" "admin" {
  bucket = aws_s3_bucket.admin.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "admin" {
  bucket = aws_s3_bucket.admin.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "admin" {
  bucket = aws_s3_bucket.admin.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_policy" "admin" {
  bucket = aws_s3_bucket.admin.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "AllowCloudFrontServicePrincipal"
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.admin.arn}/*"
      Condition = {
        ArnLike = {
          "AWS:SourceArn" = aws_cloudfront_distribution.admin.arn
        }
      }
    }]
  })
}

resource "aws_cloudfront_origin_access_control" "admin" {
  name                              = "oac-${local.admin_domain}"
  description                       = "OAC for ${local.admin_domain}"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_acm_certificate" "admin" {
  provider          = aws.us_east_1
  domain_name       = local.admin_domain
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "admin_cert_validation" {
  for_each = {
    for o in aws_acm_certificate.admin.domain_validation_options : o.domain_name => o
  }

  zone_id = data.aws_route53_zone.primary.zone_id
  name    = each.value.resource_record_name
  type    = each.value.resource_record_type
  ttl     = 300
  records = [each.value.resource_record_value]
}

resource "aws_acm_certificate_validation" "admin" {
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.admin.arn
  validation_record_fqdns = [for r in aws_route53_record.admin_cert_validation : r.fqdn]
}

# Its own policy, not the site's: a full CSP, so the panel can only talk to
# Supabase and GitHub.
resource "aws_cloudfront_response_headers_policy" "admin" {
  name    = "run-app-admin-headers"
  comment = "run-app: admin panel security headers"

  security_headers_config {
    content_security_policy {
      override = true
      content_security_policy = join("; ", [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https://${local.site_bucket_name}",
        "font-src 'self'",
        # Auth and the admin function only: a script here cannot reach the data API.
        "connect-src https://${var.supabase_project_ref}.supabase.co/auth/v1/ https://${var.supabase_project_ref}.supabase.co/functions/v1/admin https://api.github.com/repos/theodiablo/running-coach/",
        # The captcha page, for the code step (docs/admin-panel.md).
        "frame-src https://${local.site_bucket_name}",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ])
    }

    frame_options {
      override     = true
      frame_option = "DENY"
    }

    strict_transport_security {
      override                   = true
      access_control_max_age_sec = 31536000
    }

    content_type_options {
      override = true
    }

    referrer_policy {
      override        = true
      referrer_policy = "no-referrer"
    }
  }

  custom_headers_config {
    items {
      header   = "X-Robots-Tag"
      value    = "noindex, nofollow"
      override = true
    }
  }
}

resource "aws_cloudfront_distribution" "admin" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = "Admin panel (deploy.yml)"
  default_root_object = "index.html"
  price_class         = "PriceClass_100"
  http_version        = "http2"
  aliases             = [local.admin_domain]

  origin {
    origin_id                = aws_s3_bucket.admin.bucket_regional_domain_name
    domain_name              = aws_s3_bucket.admin.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.admin.id
  }

  default_cache_behavior {
    target_origin_id       = aws_s3_bucket.admin.bucket_regional_domain_name
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    # AWS-managed "CachingOptimized", as on the site.
    cache_policy_id            = "658327ea-f89d-4fab-a63d-7e88639e58f6"
    response_headers_policy_id = aws_cloudfront_response_headers_policy.admin.id
  }

  # A single-page app, as on the site.
  custom_error_response {
    error_code         = 403
    response_code      = 200
    response_page_path = "/index.html"
  }
  custom_error_response {
    error_code         = 404
    response_code      = 200
    response_page_path = "/index.html"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.admin.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

resource "aws_route53_record" "admin" {
  for_each = toset(["A", "AAAA"])

  zone_id = data.aws_route53_zone.primary.zone_id
  name    = local.admin_domain
  type    = each.value

  alias {
    name                   = aws_cloudfront_distribution.admin.domain_name
    zone_id                = aws_cloudfront_distribution.admin.hosted_zone_id
    evaluate_target_health = false
  }
}
