use crate::Failure;
use std::env;
use tokio::process::Command;

pub(super) struct EnvBearer {
    pub(super) token: String,
    pub(super) base_url: reqwest::Url,
}

impl EnvBearer {
    pub(super) fn load() -> Result<Option<Self>, Failure> {
        let token = match env::var("VAPI_TOKEN") {
            Ok(token) => token.trim().to_owned(),
            Err(env::VarError::NotPresent) => return Ok(None),
            Err(env::VarError::NotUnicode(_)) => return Err("Invalid VAPI_TOKEN".into()),
        };
        if token.is_empty() {
            return Err("VAPI_TOKEN is blank. Unset it to use CLI login.".into());
        }
        let base_url = reqwest::Url::parse(
            &env::var("VAPI_BASE_URL").unwrap_or_else(|_| "https://api.vapi.ai".into()),
        )
        .ok()
        .filter(|url| matches!(url.scheme(), "http" | "https") && url.host().is_some())
        .ok_or("Invalid API URL")?;

        Ok(Some(Self { token, base_url }))
    }

    pub(super) fn configure(&self, command: &mut Command) {
        // The pinned CLI skips profile lookup with no home. Empty child
        // values also take precedence over any .env entries.
        command
            .env("HOME", "")
            .env("USERPROFILE", "")
            .env("XDG_CONFIG_HOME", "")
            .env("APPDATA", "")
            .env("VAPI_PROFILE", "")
            .env_remove("VAPI_ALLOW_CROSS_HOST_REDIRECTS")
            .env_remove("VAPI_ALLOW_CROSS_HOST_PAGINATION")
            .env("FERN_CLI_CREDENTIAL_STORE", "file")
            .env("VAPI_TOKEN", &self.token)
            .env("VAPI_BASE_URL", self.base_url.as_str());
    }
}
