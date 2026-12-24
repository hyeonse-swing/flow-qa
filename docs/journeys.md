# Run one case across web and mobile targets

Register each environment independently with Flow QA's device or URL settings. Use test environments connected to the backend whose state crosses the handoff.

Save a journey file with one case. Each phase has its own target, platform, ordered steps and assertion. Shared values such as a test order ID can be referenced as double-braced names in step fields.

~~~json
{
  "schemaVersion": "flow-qa/journey-1",
  "id": "benefit-handoff",
  "title": "Issue and use a benefit",
  "values": { "order": "QA-42" },
  "case": {
    "id": "TC-42",
    "title": "Use the issued benefit across three environments",
    "phases": [
      {
        "target": "admin",
        "title": "Issue in admin",
        "platform": "web",
        "steps": [
          { "type": "open", "path": "/orders/{{order}}" },
          { "type": "click", "locator": { "by": "role", "value": "button", "name": "Issue benefit" } },
          { "type": "assertText", "locator": { "by": "testId", "value": "status" }, "expected": "Issued {{order}}" }
        ]
      },
      {
        "target": "phone",
        "title": "Accept in app",
        "platform": "mobile",
        "assertionTimeoutMs": 10000,
        "steps": [
          { "type": "launchApp" },
          { "type": "assertText", "locator": { "by": "testId", "value": "status" }, "expected": "Issued {{order}}" },
          { "type": "click", "locator": { "by": "testId", "value": "accept-benefit" } }
        ]
      },
      {
        "target": "customer-web",
        "title": "Verify activity on the web",
        "platform": "web",
        "steps": [
          { "type": "open", "path": "/activity/{{order}}" },
          { "type": "assertText", "locator": { "by": "testId", "value": "status" }, "expected": "Accepted {{order}}" }
        ]
      }
    ]
  }
}
~~~

~~~sh
flow-qa journey ./cases/benefit-handoff.json --out ./benefit-result --record
flow-qa report ./benefit-result # shareable summary
demo-video replay ./benefit-result --case TC-42 --out ./benefit.mp4
~~~

The phases run once in order. After a failure, the report keeps the environment, authored step when known, and error, and marks the remaining phases as not run. Each web phase uses a fresh browser session. Set up the credentials needed by each phase in your test flow. The shared values in the example are authored inputs and should contain only non-secret fixture data.

With the optional recording flag, the result's two portable files are **suite.json** and **qa-report.json**. The report embeds actual attempt clips and step times. Demo Video reads those files on its own and assembles an MP4 without running the tests again. Run the video command after a failed journey too, as long as the report was saved. The separate Markdown report stays readable without any video tooling.

Share `qa-report.share.json` for phase and step outcomes. Keep `suite.json` and `qa-report.json` together in private storage for replay. The private report includes the recorded screen pixels. A mobile engine may capture the device display. Use a shareable fixture and review the files before sharing them. Recordings are capped at 40 MiB of video data across up to 32 clips. The report flags missing clips, and the MP4 shows a text card for any phase whose screen recording is missing.
