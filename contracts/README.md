# Reader API contracts

The browser and Apple Readers use these versioned response examples in offline tests. Backchannel checks the hosted services against the same examples. Personal data, ingestion credentials and private account payloads do not belong in these fixtures.

| Request | Expected response |
| --- | --- |
| `GET https://backchnnl.app/account/status` | [Account capabilities](v1/account.json). Check `available` first. Treat absent optional capabilities as disabled. |
| `GET https://topics.backchnnl.app/sidebar-composer` | [Empty editor document](v1/composer.json). Preserve its response headers when testing the embedded editor and fallback window. |
| `GET https://discussions.backchnnl.app/v1/discussions?source=reddit&url=…` | [Listing](v1/discussions.json) for an encoded public article URL. Supported sources are `reddit` and `x`. |
| `GET https://discussions.backchnnl.app/v1/threads/{source}/{id}?limit=100&cursor=0` | [Thread and replies](v1/discussions.json). A null `nextCursor` ends pagination. Match replies by source, thread and parent ID. |

The discussion examples use `https://journal.example.org/native-merge`. IDs are strings. Timestamps are Unix milliseconds. These public lookups omit cookies and authorization. An empty successful listing has no indexed match. An unavailable service can still have matches.

The directory version describes the tested payloads. Existing unversioned URLs stay unchanged. Add optional fields compatibly. For a breaking change, publish a new contract and test both versions during the transition.
