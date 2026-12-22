We need to be alerted of any issues with the pipeline, at minimal cost.
Superseded by [002](002-cloudflare-observability.md).

Both Sentry and Datadog were investigated.
The free tier of Sentry provides email alerts, where as the free tier Data Dog does not.
Sentry only provides US & EU servers, but due to the nature of this data pipeline that shouldn't be a concern.
Therefore, Sentry will be used as the observability service.
