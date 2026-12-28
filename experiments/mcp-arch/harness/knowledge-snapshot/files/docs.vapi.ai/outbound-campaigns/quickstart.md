> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Campaigns quickstart

> Create an outbound campaign in the Vapi Dashboard or with the API, add contacts with dynamic variables, choose a calling window, and monitor each contact's result.

In about 10 minutes, you'll create a campaign that calls two fictional customers with a personalized appointment reminder. After launch, you'll monitor the campaign and open the result for each contact.

## What you'll build

A campaign that uses one assistant to call two contacts. The uploaded CSV supplies each contact's name and appointment date as dynamic variables.

## Prerequisites

* A [Vapi account](https://dashboard.vapi.ai)
* An assistant configured to handle the calls
* An outbound-capable phone number that appears in the campaign's **Phone Number** list

> **Note**
>
> Vapi Free Numbers cannot be used to launch campaigns.

## Prepare the assistant

Create an assistant that greets each contact by name and delivers the reminder. Both flows use the same system prompt.

**`System prompt`**

```text title="System prompt"
You make concise appointment-reminder calls.

Greet {{name}} and remind them that their appointment is scheduled for
{{appointment_date}}. Ask them to confirm that they can attend. If they cannot
attend, tell them that a team member will follow up. End the call after they
answer.
```

#### Dashboard

#### Create the assistant

In the [Vapi Dashboard](https://dashboard.vapi.ai), go to **Assistants** and select **Create Assistant**. Give it a name, such as `Appointment reminders`.

#### Add the system prompt

On the **Assistant** tab, paste the prompt above into **System prompt**.

#### Publish the assistant

Select **Publish**, review the changes, then select **Next**. Enter a version name, review the traffic settings, then select **Publish**. The campaign can use the published assistant.

#### cURL

#### Create the assistant

Send `POST /assistant` with the system prompt as a `system` message. Save the `id` from the response to use as the campaign's `assistantId`.

```bash
curl --request POST \
  --url https://api.vapi.ai/assistant \
  --header "Authorization: Bearer $VAPI_API_KEY" \
  --header 'Content-Type: application/json' \
  --data '{
    "name": "Appointment reminders",
    "model": {
      "provider": "openai",
      "model": "gpt-4.1",
      "messages": [
        {
          "role": "system",
          "content": "You make concise appointment-reminder calls. Greet {{name}} and remind them that their appointment is scheduled for {{appointment_date}}. Ask them to confirm that they can attend. If they cannot attend, tell them that a team member will follow up. End the call after they answer."
        }
      ]
    }
  }'
```

> **Tip**
>
> Campaign calls can reach voicemail or a phone's automated call screener. Before calling a large audience, configure the assistant to [handle voicemail and call screening](/outbound-campaigns/voicemail-and-call-screening).

## Create and launch the campaign

#### Dashboard

#### Open Campaigns

In the [Vapi Dashboard](https://dashboard.vapi.ai), select **Campaigns**, then select **Create campaign**.

#### Configure campaign details

Enter `Appointment reminders` as the **Campaign name**. Under **Phone Number**, select the number that should place the calls.

Under **Who makes the calls**, select **Assistant**, then choose the assistant you prepared. Keep **Max concurrency** at a value within your subscription's available capacity.

![Campaign Details step with fields for the campaign name, phone number, caller, and max concurrency](/_fern-files/_img/4175942ab3cb338abea5e450c47064df623d8e56eb9b4b8413edd2d87d860e36.webp)

Leave **Webhook settings (optional)** collapsed for this quickstart. Use it when your server needs campaign events or a pre-dial eligibility check.

#### Create the contact CSV

Save the following example as `appointment-reminders.csv`:

```csv
number,name,appointment_date
+14155550100,Ada,August 21 at 10:00 AM
+14155550101,Sam,August 22 at 2:30 PM
```

> **Note**
>
> Replace both reserved example numbers with numbers that you have permission to call before launching the campaign.

#### Upload and review contacts

Select **Next** to open **Contacts**. Keep **CSV upload** selected, then upload `appointment-reminders.csv`.

Confirm that both contacts appear in the preview. The preview shows names and phone numbers; `appointment_date` is still included as a dynamic variable even though additional columns do not appear in the preview.

![Contacts step showing an uploaded appointment reminders CSV and a preview of two contacts](/_fern-files/_img/309375c08b3f0da7b6ef1e51e69163265c6006e0a72fb60e0ffc3012787f367c.webp)

You can also select **Download template** to start with a sample CSV or choose **Manual add** to enter phone numbers and optional names without a file.

#### Choose the schedule

Select **Next** to open **Schedule**. Choose **Send now** for this quickstart.

To schedule the campaign instead, select **Schedule for later**, choose the time zone, and set the start and end of the calling window. Campaigns can be scheduled up to seven days in advance.

Creating the campaign either launches it immediately or schedules it. You cannot save a campaign as a draft. After you schedule a campaign, its configuration is read-only, and you can only cancel it before it runs.

> **Warning**
>
> Launching a campaign can place real phone calls. Replace the example contacts, verify local calling requirements, and confirm that you intend to call every uploaded number.

#### Launch the campaign

Review the campaign, then select **Launch campaign**. Vapi opens the campaign detail page and begins dispatching contacts as concurrency becomes available.

#### Review the results

Watch **Audience**, **Remaining calls**, **Connected calls**, and **Pick up rate** update. Use **Contact status** to filter the contact table.

A dialed contact includes its call ID, ended reason, start time, duration, and cost. Select the row to open the call record and review its transcript, recording, and analysis.

#### cURL

The API accepts contacts as JSON rather than as an uploaded CSV. Map each additional CSV column to `assistantOverrides.variableValues` for that contact.

#### Create and launch the campaign

Replace the resource IDs and example phone numbers, then send `POST /v2/campaign`. Creating a campaign launches or schedules it; there is no separate draft or launch request.

```bash
curl --request POST \
  --url https://api.vapi.ai/v2/campaign \
  --header "Authorization: Bearer $VAPI_API_KEY" \
  --header 'Content-Type: application/json' \
  --data '{
    "name": "Appointment reminders",
    "assistantId": "<assistant-id>",
    "phoneNumberId": "<phone-number-id>",
    "maxConcurrency": 10,
    "customers": [
      {
        "number": "+14155550100",
        "name": "Ada",
        "assistantOverrides": {
          "variableValues": {
            "name": "Ada",
            "appointment_date": "August 21 at 10:00 AM"
          }
        }
      },
      {
        "number": "+14155550101",
        "name": "Sam",
        "assistantOverrides": {
          "variableValues": {
            "name": "Sam",
            "appointment_date": "August 22 at 2:30 PM"
          }
        }
      }
    ]
  }'
```

Save the `id` from the response as the campaign ID.

#### Retrieve campaign progress

Request the campaign with counters to retrieve its status, contact counters, and call metrics.

```bash
curl --request GET \
  --url 'https://api.vapi.ai/v2/campaign/<campaign-id>?includeCounters=true' \
  --header "Authorization: Bearer $VAPI_API_KEY"
```

#### Retrieve contact results

List the campaign contacts to inspect each contact's status and associated call outcome.

```bash
curl --request GET \
  --url 'https://api.vapi.ai/v2/campaign/<campaign-id>/contacts?page=1&limit=20' \
  --header "Authorization: Bearer $VAPI_API_KEY"
```

## Understand the result

Each uploaded row becomes one campaign contact. The contact progresses from pending to a terminal result such as completed, failed, skipped, or pre-dial failed.

The campaign ends after every contact reaches a terminal result or you cancel the campaign. Canceling removes calls that have not started; calls already in progress finish normally.

After creation, the campaign is read-only: you can monitor it and review its results, but you cannot edit or rerun it. Select **Duplicate campaign**, review the copied configuration and contacts, and launch the duplicate as a new campaign.

## Next steps

#### [Campaigns overview](/outbound-campaigns/overview)

Understand campaign components, lifecycle, and results.

#### [Build a personalized appointment campaign](/outbound-campaigns/build-personalized-appointment-campaign)

Combine CSV variables, voicemail handling, scheduling, concurrency, and webhooks.