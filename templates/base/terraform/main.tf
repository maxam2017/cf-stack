terraform {
  required_version = ">= 1.10, < 2.0"
  backend "s3" {
    key                         = "production.tfstate"
    region                      = "auto"
    skip_credentials_validation = true
    skip_metadata_api_check     = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_s3_checksum            = true
    use_path_style              = true
    use_lockfile                = true
  }
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }
}

# Provider and backend credentials come from environment variables, never HCL.
provider "cloudflare" {}

variable "cloudflare_account_id" {
  type = string
}

variable "cf_stack_shared_staging" {
  type    = bool
  default = false
}

locals {
  manifest  = jsondecode(file("${path.module}/../resources.json"))
  resources = local.manifest.resources
  # Keep the physical name calculation in sync with sharedStagingResourceName.
  resource_names = {
    for binding, item in local.resources : binding => (
      var.cf_stack_shared_staging
      ? "cfstg-${substr(local.manifest.project.id, 0, 8)}-${substr(sha256("${local.manifest.project.id}:${binding}:${item.name}"), 0, 24)}"
      : item.name
    ) if item.type != "do"
  }
}

resource "cloudflare_workers_kv_namespace" "app" {
  for_each   = { for binding, item in local.resources : binding => item if item.type == "kv" }
  account_id = var.cloudflare_account_id
  title      = local.resource_names[each.key]
}

resource "cloudflare_d1_database" "app" {
  for_each   = { for binding, item in local.resources : binding => item if item.type == "d1" }
  account_id = var.cloudflare_account_id
  name       = local.resource_names[each.key]
}

resource "cloudflare_r2_bucket" "app" {
  for_each      = { for binding, item in local.resources : binding => item if item.type == "r2" }
  account_id    = var.cloudflare_account_id
  name          = local.resource_names[each.key]
  storage_class = "Standard"
}

# Contract consumed by cloudflare.config.ts and scripts/migrate.mjs.
# Custom .tf files may add bindings by extending this output explicitly.
output "cf_stack_bindings" {
  value = merge(
    { for binding, item in cloudflare_workers_kv_namespace.app : binding => {
      type = "kv", id = item.id, name = item.title
    } },
    { for binding, item in cloudflare_d1_database.app : binding => {
      type = "d1", id = item.id, name = item.name
    } },
    { for binding, item in cloudflare_r2_bucket.app : binding => {
      type = "r2", id = item.name, name = item.name
    } }
  )
}
