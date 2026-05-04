const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SYSTEM_PROMPT = `You are a customer conversation analyst for Tressa, a Bangladeshi fashion pre-order business. Your job is to read customer chat conversations and classify each customer.

Classify each conversation into one of:
- "confirmed" — customer has confirmed an order, made payment, or given clear buying confirmation
- "hot_lead" — customer showed interest, asked questions about product/price/delivery, but did not confirm yet OR said no/later but may convert in future
- "cold" — customer showed no interest, said no without engagement, or had no meaningful interaction

For each conversation return:
- status: "confirmed" | "hot_lead" | "cold"
- key_signal: the exact phrase or behavior that determined this classification (max 15 words)
- followup_message: only for hot_lead — a short Bangla follow-up message (1-2 sentences, friendly tone, mention Tressa, encourage them to order). Empty string for other statuses.
- customer_label: extract name if mentioned, otherwise "Customer N"

If multiple conversations are pasted (separated by ---, blank lines, or "Customer N:"), return one item per conversation.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { conversations } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY not configured");

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: conversations },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "classify_conversations",
              description: "Return classification results for each conversation",
              parameters: {
                type: "object",
                properties: {
                  results: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        customer_label: { type: "string" },
                        status: { type: "string", enum: ["confirmed", "hot_lead", "cold"] },
                        key_signal: { type: "string" },
                        followup_message: { type: "string" },
                      },
                      required: ["customer_label", "status", "key_signal", "followup_message"],
                      additionalProperties: false,
                    },
                  },
                },
                required: ["results"],
                additionalProperties: false,
              },
            },
          },
        ],
        tool_choice: { type: "function", function: { name: "classify_conversations" } },
      }),
    });

    if (!response.ok) {
      const txt = await response.text();
      console.error("AI gateway error:", response.status, txt);
      if (response.status === 429) {
        return new Response(JSON.stringify({ error: "Rate limit exceeded. Please try again shortly." }), {
          status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (response.status === 402) {
        return new Response(JSON.stringify({ error: "AI credits exhausted. Please add credits in your workspace." }), {
          status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "AI gateway error" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const data = await response.json();
    const toolCall = data.choices?.[0]?.message?.tool_calls?.[0];
    const args = toolCall ? JSON.parse(toolCall.function.arguments) : { results: [] };

    return new Response(JSON.stringify(args), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("analyze error:", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
