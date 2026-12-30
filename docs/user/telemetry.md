# Privacy and telemetry

In **Settings → General → Privacy & telemetry** on web or desktop choose a level. Usage events exclude prompts, replies, file contents and repository names. See the [privacy policy](https://t3.codes/privacy-policy) for collection and retention details.

- **Minimal** (default) sends individual events with device and app details, provider, catalog model, permissions, tool names, outcomes, timings and token counts. Vendor lists can include early-access models. Custom names become labels. Connection diagnostics are on.
- **Full** adds filtered custom model names, sign-in type, enabled providers, changed setting names, tool counts, performance and automatic error reports. **Assume a custom name can identify your company or deployment.**
- **Off** stops usage events, automatic error reports and connection diagnostics. Queued events are dropped. In-flight requests can finish. Provider requests, update checks, mobile reports, local logs and your own exports have separate controls.

## Check other devices

Settings lists computers that differ from this device. Changes apply to connected, writable, unlocked hosts. Check which hosts accepted the change. Applying Full can immediately raise connected hosts on Minimal. Raising a host from Off needs confirmation. Reconnecting can lower a host's level if your choice is newer, never raise it.

Check offline or read-only hosts directly. Hosts that predate the three levels ignore your saved choice. To opt out, set `T3CODE_TELEMETRY_ENABLED=false` on those hosts.

## Environment variables and managed policies

Set `T3CODE_TELEMETRY_ENABLED=false` before starting a server. For a [command-line host](./background-service.md#command-line-host), set the variable in the supervisor’s environment and restart the process. For desktop set it in your login shell or PowerShell profile and restart. For WSL set it in Windows user environment variables. Check that Settings shows a locked level.

Precedence, highest first:

1. [Managed policy](./managed-policy.md#other-capabilities) disabling telemetry
2. `DO_NOT_TRACK=1`
3. `T3CODE_TELEMETRY_ENABLED=false`
4. `T3CODE_TELEMETRY_TIER` (`off`, `minimal` or `full`, invalid values mean Off)
5. `T3CODE_TELEMETRY_ENABLED=true` (can override saved Off)
6. CI detection (Off), then saved choice

## Separate diagnostics

- On mobile disable **Send crash reports** and **Send connection traces** in **Settings → About T3 Code → Diagnostics**. Host settings don't control these. Crash reports can include messages, stack traces and IDs. Review local reports before sharing.
- In builds configured for relay tracing, connection traces can include timings, request paths, thread and environment IDs, session ID, version and error types.

## Your data

Hashed IDs link installations and devices over time. Turning telemetry off leaves previous data in place. Usage events go to `ingest.t3.codes/v2/events` and can reach PostHog. Usage events expire after five years plus cleanup time. Device links have no fixed expiry.

Email [privacy@t3.tools](mailto:privacy@t3.tools) to request a copy or deletion of your data. Include the contents of the `anonymous-id` file from each computer running T3 Code. Mobile crash reports and connection traces use separate identifiers.

## Agent feedback

This build disables agent feedback at every level. Agents have no feedback tools and `t3 feedback` sends nothing.

## Export diagnostics to your own OpenTelemetry receiver

This sends traces, metrics, and logs to a receiver that you run. It is separate from T3 Code telemetry, and Off does not stop it.

Open **Settings → Maintenance → Diagnostics** (per environment), enter OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to check the connection.

`T3CODE_OTLP_*_URL` and the standard `OTEL_EXPORTER_OTLP_*` variables override saved settings. For auth and protobuf, use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents.

Saved endpoints are sent without headers. For a receiver that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
