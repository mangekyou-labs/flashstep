# Ticket 30: host options

All prices and pages checked 2026-12-22. Nothing was bought, signed up for or changed. Prices are before tax unless stated. Source numbers like [1] are listed at the end.

## Recommendation

**AWS Lightsail, Singapore, Linux $12 bundle (2 GB), plus one .com domain.** About **$12.98 a month** and **$155.81 in the first year**, before tax and snapshots.

Why:
- It is in Singapore, close to UTC+7.
- AWS lists no lower transfer allowance or different bundle price for Singapore [1].
- 2 GB holds the measured 1.1 GiB peak with some room. Add 2 GB of swap for image builds.
- It has 2 vCPU at this price. DigitalOcean's $12 size has 1.
- You can move to a bigger bundle from a snapshot [3].

If you prefer not to add swap or watch memory, take the 4 GB bundle at $24.

## The three to choose from

| | A. Lightsail (recommended) | B. Own hardware + Cloudflare Tunnel | C. DigitalOcean |
|---|---|---|---|
| Plan | Linux, $12 bundle, public IPv4 | Named Cloudflare Tunnel, Free plan | Basic Droplet, 4 GiB |
| vCPU / RAM / disk | 2 / 2 GB / 60 GB SSD (CPU baseline 20% per vCPU) | your machine | 2 / 4 GiB / 80 GiB SSD |
| Architecture | x86-64 (assumed, not on the fetched page) | your machine | x86-64 (assumed) |
| Region | Singapore (ap-southeast-1) | your home | Singapore (SGP1) |
| Traffic | 3 TB | your ISP; tunnel page claims no throughput limit | 4,000 GiB |
| Monthly price | USD 12 | USD 0 | USD 24 |
| IPv4 | included, static IP free while attached | none needed | included |
| Tax | extra, depends on billing country. Singapore GST 9% | on the domain only, if any | Singapore 9%, Vietnam 10%, Thailand 7%, Indonesia 12% |
| Backup / snapshot | USD 0.05 per GB-month | your own | weekly backup 20% (USD 4.80), daily 30% (USD 7.20), snapshot USD 0.06 per GB-month |
| Minimum term | none stated, hourly, capped monthly | none | none, per-second billing |
| Sign-up | AWS account. Payment method "not required for most new customers". Phone check not confirmed | Cloudflare account and a domain on Cloudflare. Card need not confirmed | Card or PayPal etc. No prepaid or virtual cards. Possible hold up to 7 days |
| Singapore price differs? | No difference listed | n/a | No regional price shown |
| Singapore orders restricted? | None found | n/a | None listed |
| Total per month (with domain) | **USD 12.98** | **USD 0.98** plus power | **USD 24.98** |
| Total first year | **USD 155.81** | **USD 11.81** plus power and any hardware | **USD 299.81** (USD 357.41 with weekly backup) |
| Sources | [1][2][3][4][5] | [13][14][17] | [6][7][8][9] |

### Trade-offs

**A. Lightsail**
- Least memory headroom of the three.
- The AWS console is more complex than DigitalOcean's.
- Choose the **Paid plan** at sign-up. The Free plan closes the account after 6 months or when credits run out [5]. That would take the stack down.
- New accounts get USD 100 to 200 in credits [5]. I did not confirm they cover Lightsail, so the totals ignore them.
- Stopping an instance does not stop charges [2].

**B. Own hardware**
- Cheapest.
- Home power, home internet and sleep settings become your uptime. The missed Cutoff happened because a laptop slept. A laptop is a poor choice. A mini PC or always-on desktop with a UPS is better. I did not price hardware.
- Needs a repo change: add a `cloudflared` service (or run it on the host) pointing at Caddy, keeping `SITE_SCHEME=http://`. No ports are opened.
- TLS ends at Cloudflare. Use single-level names such as `kora.example.com`. Deeper names need a paid certificate [13].
- A Mac or other arm64 machine already matches the tested images.

**C. DigitalOcean**
- Simple to run and 4 GB gives comfortable room.
- About twice the price of A.
- The USD 18 size (2 vCPU, 2 GiB, 60 GiB, 3,000 GiB) is a middle option.

## Other candidates checked

| Option | Specs | Price per month | Why not in the top three |
|---|---|---|---|
| Hetzner CPX12, Singapore | 1 vCPU, 2 GB, 40 GB, x86, 0.5 TB, IPv4 included | EUR 15.99 (Germany 11.99, Finland 9.99) [10] | Dearer than A. Live stock not verified |
| Hetzner CPX22, Singapore | 2 vCPU, 4 GB, 80 GB, 1 TB | EUR 26.99 (Germany 19.99, Finland 16.99) [10] | Dearer than C |
| OVHcloud VPS-1, Singapore | 2 vCPU, 4 GB, 40 GB, 500 GB quota | USD 5.35 monthly, 4.54 on 12 months [18] | **Out of stock in Singapore** (and every other location) [19] |
| OVHcloud VPS-2 | 4 vCPU, 8 GB, 75 GB, 1 TB quota in APAC | USD 10 monthly, 9.50 on 6, 8.50 on 12, plus 9% tax. Snapshot USD 0.60. Weekly backup included [18] | **Out of stock in Singapore.** Available in Mumbai only [19] |
| Oracle Always Free A1 | 2 OCPU, 12 GB, Arm, 200 GB disk, 10 TB out, 5 volume backups | USD 0 [11] | Idle reclaim risk, see below |

Notes:
- **Cheapest paid VPS if Mumbai is acceptable:** OVHcloud VPS-2 at USD 10 month to month (about USD 10.90 with 9% tax, plus domain). It is farther from UTC+7 than Singapore. Latency not measured. Stock can change, so check again before ordering.
- **Hetzner restrictions:** a limit on new cloud servers ran from 2026-06-26 to 2026-11-27 and is marked resolved [20]. Hetzner can still restrict a location temporarily [21]. Check in the console. CPX12 first year would be EUR 191.88 plus the domain. Traffic over the quota in Singapore is EUR 7.40 per TB. Backups add 20% [22]. No minimum term beyond one hour [22]. IPv4 alone is EUR 0.50, and the CPX page says prices include it [10][23]. All prices exclude VAT. Sign-up may ask for ID or a card prepayment [24].
- **Oracle:** an Always Free instance may be reclaimed if over 7 days CPU (95th percentile), network and memory are all under 20% [11]. This stack uses very little CPU, and 1.1 GiB is about 9% of 12 GB, so it would likely qualify. Upgrading to Pay As You Go may avoid this, but I did not confirm it. Oracle also warns of "out of host capacity" [11]. Sign-up needs a credit or debit card (no prepaid or virtual), with a temporary hold, and the home region is permanent [25]. Singapore capacity not checked.
- **Vultr:** its pricing page showed no plan prices, so it is not compared [26].

## Fixed HTTPS names

### Own domain (recommended)

- .com at Porkbun: USD 11.81 to register and USD 11.81 a year to renew [15].
- Cheap first years can renew much higher. Porkbun .xyz is USD 2.04, then USD 14.21 [16].
- Cloudflare Registrar sells at cost. Third-party sites say about USD 11.17 for .com [17]. I did not see an official figure.

### Free hostname (USD 0): DuckDNS

It should work for `streamer.NAME.duckdns.org`, `heartbeat.NAME.duckdns.org` and `kora.NAME.duckdns.org`.
- Tested today: a sub-name of a DuckDNS name resolves to the same address as the name itself [27].
- `duckdns.org` is on the Public Suffix List [28], so Let's Encrypt limits apply to your own name, not to all DuckDNS users [29].
- Caddy certificate issuance was **not tested**.

Risks:
- DuckDNS is a free service with no promise of uptime. If its DNS fails, the app cannot reach the stack and renewals fail.
- You do not own the name. If it is lost, the Vercel values must change and the app must be rebuilt.
- A leaked DuckDNS token lets someone repoint your names.
- Reinstalling and losing the `caddy-data` volume repeatedly can hit the limit of 5 identical certificates in 7 days [29].
- It does not work with a Cloudflare Tunnel (option B).

Avoid `sslip.io` and `nip.io`: they are not on the Public Suffix List [28], so their rate limit is shared with strangers unless they hold an exemption (not checked).

## Image builds by architecture

| Part | arm64 | x86-64 (amd64) |
|---|---|---|
| Rehearsal image (`node:24-slim`) | Tested: the image exists and ran on your Mac | Inferred: base image publishes amd64 [30] |
| Gateway base (`node:24-bookworm-slim`) | Tested | Inferred [30] |
| `ghcr.io/solana-foundation/kora:v3.1.0` | Tested | Inferred: the registry lists an amd64 manifest [31] |
| `caddy:2-alpine` | Tested | Inferred [30] |
| JavaScript dependencies | Tested | Inferred: `yarn.lock` has x64 builds of native packages such as esbuild |

- The Kora stage only copies a prebuilt binary. It does not compile Rust, so build memory is mostly `yarn install`.
- "Tested" means the arm64 images exist locally. I did not rebuild them today. Nothing was built for amd64.
- Building on the 2 GB host is **not tested**. Add swap. Building on the Mac for x86 means emulation and copying images over.

## Alert when the whole machine is down

Today the alerts come from the Crank hosts themselves. One host can report the other. If the machine is down, nothing is sent. `GET /crank-status` answers 200 even when heartbeats are old, so a plain uptime check does not catch stale heartbeats.

Free design, a dead man's switch:
1. Create a check at Healthchecks.io. The free plan allows 20 checks [32]. It supports Telegram [33].
2. On the host, run a cron job every minute. It reads `/crank-status`. It pings the check only if **both** hosts have a heartbeat newer than 60 seconds.
3. If the machine, network or both hosts stop, pings stop and Healthchecks sends the Telegram message. A period of 1 minute and grace of 5 minutes is a reasonable start.

This needs a small script and a runbook entry. The free plan's terms do not say whether commercial use is allowed [34].

Optional second check: UptimeRobot free (50 monitors, every 5 minutes, described as fine for commercial use) on the heartbeat URL, to test reachability from outside [35]. Telegram on its free plan was not confirmed.

## What you must do yourself

For option A:
1. Create the AWS account, choose the Paid plan, add a payment method, turn on MFA and a billing alert.
2. Buy the domain.
3. Create the instance in Singapore, attach a static IP, open ports 80 and 443.
4. Add A records for `streamer`, `heartbeat` and `kora`.
5. Create the Healthchecks account and connect Telegram.
6. Move the secrets and stop the laptop's Crank hosts and gateway.
7. Update the Vercel Preview URLs and `STREAMER_URL` on Render.

Setup details to carry into the runbook:
- Set `DOMAIN`, empty `SITE_SCHEME`, `HTTP_PORT=80` and `HTTPS_PORT=443` in `.env`. The defaults are 8080 and 8443.
- Only the `account` service builds the shared image. If you do not start Account on this host, run `docker compose build account` first.
- The `Caddyfile` also defines `account.` and `slate.`. With no DNS records, Caddy will keep failing to get certificates for them. Remove those two blocks or accept the log noise.
- Enable Docker at boot. The services already use `restart: unless-stopped`.

For option B: buy the domain, move its DNS to Cloudflare, create the tunnel, stop the machine from sleeping, plus steps 5 to 7.

## Open questions

1. Is spending about USD 13 a month acceptable, and which currency and billing country (this sets tax)?
2. Do you own a machine that can stay on all the time, with stable power and internet?
3. Is Mumbai acceptable, if that opens the cheaper OVHcloud plan?
4. Do you already own a domain you can use?
5. How much traffic and RPC load does one full market really use? Traffic was not measured. Every quota above looks large for this stack, but that is a guess.
6. Is memory during a lookback on Linux close to the Mac figures?

The 429 sampler errors in the ticket depend on RPC allowance, not on the host. They are not covered here. A new host has a new IP, which may change behaviour on IP-limited RPCs.

## Sources (all checked 2026-12-22)

1. https://aws.amazon.com/lightsail/pricing/
2. https://aws.amazon.com/lightsail/faq/
3. https://docs.aws.amazon.com/lightsail/latest/userguide/baseline-cpu-performance.html
4. https://docs.aws.amazon.com/lightsail/latest/userguide/understanding-regions-and-availability-zones-in-amazon-lightsail.html
5. https://aws.amazon.com/free/ and https://aws.amazon.com/free/free-tier-faqs/ ; GST: https://aws.amazon.com/tax-help/singapore/
6. https://www.digitalocean.com/pricing/droplets
7. https://docs.digitalocean.com/platform/regional-availability/
8. https://docs.digitalocean.com/platform/billing/manage-payment-methods/
9. https://docs.digitalocean.com/products/billing/taxes/
10. https://www.hetzner.com/cloud/regular-performance
11. https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
13. https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/
14. https://www.cloudflare.com/plans/zero-trust-services/
15. https://porkbun.com/products/domains
16. https://api.porkbun.com/api/json/v3/pricing/get
17. Third party, via search: https://www.stackscored.com/pricing/domain-registrars/cloudflare-registrar/ and https://webbuilding.net/domain-registrars/cloudflare/
18. https://ca.api.ovh.com/1.0/order/catalog/public/vps?ovhSubsidiary=ASIA ; plan cards and APAC quota: https://www.ovhcloud.com/asia/vps/
19. https://ca.api.ovh.com/1.0/vps/order/rule/datacenter?ovhSubsidiary=ASIA&planCode=vps-2027-model1 (also model2)
20. https://status.hetzner.com/incident/0a75c7ae-3377-41dc-aabe-601063724d24
21. https://docs.hetzner.com/cloud/general/faq
22. https://docs.hetzner.com/cloud/billing/faq/
23. https://docs.hetzner.com/cloud/servers/primary-ips/overview/
24. https://docs.hetzner.com/general/security-and-identify/fraud-prevention-faq/ (seen via search excerpt)
25. https://www.oracle.com/cloud/free/faq/ (seen via search excerpt; the page itself refused the fetch, and the excerpt may be old)
26. https://www.vultr.com/pricing/
27. `dig` on test.duckdns.org and a sub-name; background: https://www.duckdns.org/spec.jsp
28. https://publicsuffix.org/list/public_suffix_list.dat
29. https://letsencrypt.org/docs/rate-limits/
30. https://hub.docker.com/_/node and https://hub.docker.com/_/caddy (tag API)
31. https://ghcr.io/v2/solana-foundation/kora/manifests/v3.1.0
32. https://healthchecks.io/pricing/
33. https://healthchecks.io/integrations/telegram/
34. https://healthchecks.io/terms/
35. https://uptimerobot.com/pricing/
