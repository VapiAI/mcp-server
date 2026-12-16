> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Client-side tools (Web SDK)

> Handle Vapi tool calls entirely in the browser with the Web SDK, triggering UI side effects like notifications or state changes without a server URL.

## Overview

Use the Web SDK to handle tool-calls entirely on the client. This lets your assistant trigger UI-side effects (like showing notifications or changing state) directly in the browser.

**In this guide, you'll learn to:**

* Define a client-side tool with the Web SDK
* Receive and handle `tool-calls` events on the client
* Inject extra context during a call with an `add-message` message

> **Warning**
>
> Client-side tools cannot send a tool "result" back to the model. If the model must use the output of a tool to continue reasoning, implement a server-based tool instead. See: [Server-based Function tools](https://docs.vapi.ai/tools/custom-tools).

> **Info**
>
> To make a tool client-side, simply **do not provide a server URL**. The tool specification is delivered to the browser, and the Web SDK emits `tool-calls` messages that your frontend can handle.

## Quickstart

1. Install the Web SDK:

```bash
npm install @vapi-ai/web
```

2. Start a call with your tool defined in the `model.tools` array and subscribe to `clientMessages: ['tool-calls']`.
3. Listen for `message.type === 'tool-calls'` and perform the desired UI update. No response is sent back to the model.
4. (Optional) Inject context mid-call using `vapi.send({ type: 'add-message', ... })`.

## Complete example (React + Web SDK)

```tsx
import Vapi from '@vapi-ai/web';
import { useCallback, useState } from 'react';

const vapi = new Vapi('<YOUR_PUBLIC_KEY>');

function App() {
  const [notification, setNotification] = useState<string | null>(null);

  const handleUIUpdate = useCallback((message?: string) => {
    setNotification(message || 'UI Update Triggered!');
    setTimeout(() => setNotification(null), 3000);
  }, []);

  // 1) Listen for client tool-calls and update the UI
  vapi.on('message', (message) => {
    console.log('Message:', message);

    if (message.type === 'tool-calls') {
      const toolCalls = message.toolCallList;

      toolCalls.forEach((toolCall) => {
        const functionName = toolCall.function?.name;
        let parameters: Record<string, unknown> = {};

        try {
          const args = toolCall.function?.arguments;
          if (typeof args === 'string') {
            parameters = JSON.parse(args || '{}');
          } else if (typeof args === 'object' && args !== null) {
            parameters = args as Record<string, unknown>;
          } else {
            parameters = {};
          }
        } catch (err) {
          console.error('Failed to parse toolCall arguments:', err);
          return;
        }

        if (functionName === 'updateUI') {
          handleUIUpdate((parameters as any).message);
        }
      });
    }
  });

  // 2) Start the call with a client-side tool (no server URL)
  const startCall = useCallback(() => {
    vapi.start({
      model: {
        provider: 'openai',
        model: 'gpt-4.1',
        messages: [
          {
            role: 'system',
            content:
              "You are an attentive assistant who can interact with the application's user interface by calling available tools. Whenever the user asks to update, refresh, change, or otherwise modify the UI, or hints that some UI update should occur, always use the 'updateUI' tool call with the requested action and relevant data. Use tool calls proactively if you determine that a UI update would be helpful.",
          },
        ],
        tools: [
          {
            type: 'function',
            async: true,
            function: {
              name: 'updateUI',
              description:
                'Call this function to initiate any UI update whenever the user requests or implies they want the user interface to change (for example: show a message, highlight something, trigger an animation, etc). Provide an \'action\' describing the update and an optional \'data\' object with specifics.',
              parameters: {
                type: 'object',
                properties: {
                  message: {
                    description:
                      'Feel free to start with any brief introduction message in 10 words.',
                    type: 'string',
                    default: '',
                  },
                },
                required: ['message'],
              },
            },
            messages: [
              {
                type: 'request-start',
                content: 'Updating UI...',
                blocking: false,
              },
            ],
          },
        ],
      },
      voice: { provider: 'vapi', version: 2, voiceId: 'Elliot' },
      transcriber: { provider: 'deepgram', model: 'nova-2', language: 'en' },
      name: 'Alex - Test',
      firstMessage: 'Hello.',
      voicemailMessage: "Please call back when you're available.",
      endCallMessage: 'Goodbye.',
      clientMessages: ['tool-calls'], // subscribe to client-side tool calls
    });
  }, []);

  const stopCall = useCallback(() => {
    vapi.stop();
  }, []);

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    }}>
      {notification && (
        <div style={{
          position: 'fixed',
          top: 20,
          left: '50%',
          transform: 'translateX(-50%)',
          background: '#10b981',
          color: '#fff',
          padding: '16px 24px',
          textAlign: 'center',
          borderRadius: '12px',
          zIndex: 1000,
          maxWidth: 400,
          boxShadow: '0 10px 25px rgba(0, 0, 0, 0.2)',
          fontSize: '14px',
          fontWeight: 500,
        }}>
          {notification}
        </div>
      )}

      <div style={{
        background: 'white',
        padding: '48px',
        borderRadius: '20px',
        boxShadow: '0 20px 60px rgba(0, 0, 0, 0.3)',
        textAlign: 'center',
        maxWidth: '400px',
        width: '100%',
      }}>
        <h1 style={{
          fontSize: '32px',
          fontWeight: 700,
          color: '#1f2937',
          marginBottom: '12px',
          marginTop: 0,
        }}>
          Vapi Client Tool Calls
        </h1>

        <p style={{
          fontSize: '16px',
          color: '#6b7280',
          marginBottom: '32px',
          marginTop: 0,
        }}>
          Start a call and ask the assistant to trigger UI updates
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <button
            onClick={startCall}
            style={{
              background:
                'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
              color: 'white',
              border: 'none',
              padding: '16px 32px',
              borderRadius: '12px',
              fontSize: '16px',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'transform 0.2s, box-shadow 0.2s',
              boxShadow: '0 4px 12px rgba(102, 126, 234, 0.4)',
            }}
            onMouseEnter={(e) => {
              (e.target as HTMLButtonElement).style.transform = 'translateY(-2px)';
              (e.target as HTMLButtonElement).style.boxShadow =
                '0 6px 20px rgba(102, 126, 234, 0.5)';
            }}
            onMouseLeave={(e) => {
              (e.target as HTMLButtonElement).style.transform = 'translateY(0)';
              (e.target as HTMLButtonElement).style.boxShadow =
                '0 4px 12px rgba(102, 126, 234, 0.4)';
            }}
          >
            Start Call
          </button>

          <button
            onClick={stopCall}
            style={{
              background: 'white',
              color: '#ef4444',
              border: '2px solid #ef4444',
              padding: '16px 32px',
              borderRadius: '12px',
              fontSize: '16px',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.2s',
            }}
            onMouseEnter={(e) => {
              (e.target as HTMLButtonElement).style.background = '#ef4444';
              (e.target as HTMLButtonElement).style.color = 'white';
            }}
            onMouseLeave={(e) => {
              (e.target as HTMLButtonElement).style.background = 'white';
              (e.target as HTMLButtonElement).style.color = '#ef4444';
            }}
          >
            Stop Call
          </button>
        </div>
      </div>
    </div>
  );
}

export default App;
```

## Inject data during the call

Send an `add-message` message with `vapi.send` to provide extra context mid-call. This does not return results for a tool; it adds messages the model can see. By default `triggerResponseEnabled` is set to `true` and the assistant should respond to the new message right away.

```ts
// Inject system-level context
vapi.send({
  type: 'add-message',
  message: {
    role: 'system',
    content: 'Context: userId=123, plan=premium, theme=dark',
  },
});

// Inject a user message
vapi.send({
  type: 'add-message',
  message: {
    role: 'user',
    content: 'FYI: I switched to the settings tab.',
  },
});
```

> **Note**
>
> If you need the model to **consume tool outputs** (e.g., fetch data and continue reasoning with it), implement a server-based tool. See [Function tools](https://docs.vapi.ai/tools/custom-tools).

## Key points

* **Client-only execution**: Omit the server URL to run tools on the client.
* **One-way side effects**: Client tools do not send results back to the model.
* **Subscribe to events**: Use `clientMessages: ['tool-calls']` and handle `message.type === 'tool-calls'`.
* **Add context**: Use `vapi.send` with an `add-message` message to inject data mid-call.

## Next steps

* **Server-based tools**: Learn how to return results back to the model with [Function tools](/tools/custom-tools).
* **API reference**: See [Tools API](/api-reference/tools/create) for full configuration options.