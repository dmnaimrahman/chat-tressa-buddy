# Tressa Chat Insights

Build a full AI-powered Customer Conversation Analyzer tool for my business "Tressa" — a pre-order fashion e-commerce shop. This tool will let me paste customer chat conversations and the AI will automatically read them and categorize each customer.

---

CORE FUNCTIONALITY:

The tool has a single text area where I paste one or multiple customer conversations. After clicking "Analyze", the AI reads every conversation and classifies each customer into exactly one of these 3 categories:

1. CONFIRMED ORDER

   Trigger: conversation contains order confirmation signals such as:

   - "your order is confirmed", "order placed", "payment received", "bkash/nagad done", "send korbo", "dibo", "nibo", "order disi", "confirm", "hobe", "ready", "pathao", "courier" — or any clear buying intent + agreement

   - Label: green badge "Confirmed"

2. POTENTIAL LEAD (Hot)

   Trigger: customer showed interest, asked price/size/delivery questions, but said "no", "na", "later", "pore", "next time", "ekhon na", "budget nai", "chinta korbo" — OR replied but didn't commit

   - Label: amber badge "Hot Lead"

3. COLD / NOT INTERESTED

   Trigger: customer ignored, said only "no" with no follow-up interest, blocked, or conversation has zero engagement

   - Label: gray badge "Cold"

---

UI LAYOUT:

Page has a dark theme matching Tressa's brand: background #111111, accent color #d4a017 (golden), text white/light gray.

TOP SECTION — Input area:

- Large textarea (full width, min 200px height, dark background #1a1a1a, gold border on focus)

- Placeholder text: "Paste your customer conversation(s) here... You can paste multiple chats, just separate them with a line like --- or Customer 2:"

- Below textarea: a golden "Analyze Conversations" button (full width on mobile)

- Small helper text: "Supports Bangla, English, or mixed conversations"

RESULTS SECTION — appears below after analysis:

- Summary bar at top showing 3 metric cards side by side:

  - Green card: "Confirmed Orders" with count

  - Amber card: "Hot Leads" with count  

  - Gray card: "Cold / Not Interested" with count

- Below summary: individual result cards, one per detected customer/conversation

  Each card contains:

  - Customer label (Customer 1, Customer 2... or name if detectable)

  - Status badge (Confirmed / Hot Lead / Cold) with matching color

  - "Key Signal" — 1 short sentence explaining WHY this classification was made (quote the exact phrase from chat that triggered it)

  - For "Hot Lead" cards only: show a "Follow-up Suggestion" — a 1-line suggested message to send this customer to convert them (in Bangla)

  - A "Copy Follow-up" button for Hot Lead cards

FILTER BAR above results:

- 3 filter buttons: "All" | "Confirmed" | "Hot Leads" | "Cold"

- Clicking filters shows only that category

EXPORT BUTTON:

- "Export as CSV" button — downloads a CSV with columns: Customer, Status, Key Signal, Follow-up Message

---

AI INTEGRATION (use Anthropic Claude API):

System prompt to send to Claude API:

"""

You are a customer conversation analyst for Tressa, a Bangladeshi fashion pre-order business. Your job is to read customer chat conversations and classify each customer.

Classify each conversation into one of:

- "confirmed" — customer has confirmed an order, made payment, or given clear buying confirmation

- "hot_lead" — customer showed interest, asked questions about product/price/delivery, but did not confirm yet OR said no/later but may convert in future

- "cold" — customer showed no interest, said no without engagement, or had no meaningful interaction

For each conversation return:

- status: "confirmed" | "hot_lead" | "cold"

- key_signal: the exact phrase or behavior that determined this classification (max 15 words)

- followup_message: only for hot_lead — a short Bangla follow-up message (1-2 sentences, friendly tone, mention Tressa, encourage them to order)

- customer_label: extract name if mentioned, otherwise "Customer N"

Respond ONLY in valid JSON array format. No explanation, no markdown. Example:

[

  {

    "customer_label": "Riya",

    "status": "hot_lead",

    "key_signal": "Asked about size and price but said 'pore dekhbo'",

    "followup_message": "Riya apa, Tressa-r নতুন collection এসে গেছে! আপনার পছন্দের productটা এখনো available আছে, order দিলে এই সপ্তাহেই পাঠিয়ে দিতে পারব।"

  }

]

"""

User message to send: the pasted conversation text

Parse the JSON response and render each item as a result card.

---

TECHNICAL REQUIREMENTS:

- Use Claude claude-sonnet-4-20250514 model

- max_tokens: 1500

- Show a loading spinner with text "AI reading your conversations..." during API call

- Handle errors gracefully: if API fails, show "Analysis failed — please try again"

- The textarea should auto-detect if multiple conversations are pasted (look for separators like ---, "Customer 2:", or blank lines between chunks) and number them

- Mobile fully responsive

- The filter buttons update result count badges in real time

- CSV export must work client-side (no backend needed)

- Add a "Clear & Start Over" button after results appear

---

BRAND COLORS TO USE:

- Background: #111111

- Card background: #1a1a1a

- Border: #2a2a2a

- Gold accent: #d4a017

- Confirmed green: #16a34a

- Hot lead amber: #d97706

- Cold gray: #6b7280

- Text: #f5f5f5 (primary), #a3a3a3 (secondary)

---

## Local Development

Requires Node.js 18+ and npm.

```sh
git clone <this-repository-url>
cd chat-tressa-buddy
cp .env.example .env
# Fill in VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, and VITE_SUPABASE_PROJECT_ID in .env
npm install
npm run dev
```

## Standalone Deployment (Supabase CLI + Vercel)

### 1. Backend (Supabase)

1. Create a new project in the [Supabase Dashboard](https://supabase.com/dashboard).
2. Link this repository and push database migrations:
   ```sh
   npx supabase login
   npx supabase link --project-ref <YOUR_PROJECT_REF>
   npx supabase db push
   ```
3. Set required Edge Function secrets:
   ```sh
   npx supabase secrets set GEMINI_API_KEY=<YOUR_GEMINI_API_KEY>
   ```
4. Deploy Edge Functions:
   ```sh
   npx supabase functions deploy
   ```

### 2. Frontend (Vercel)

1. Import this repository in [Vercel](https://vercel.com) (Vite preset is detected automatically).
2. Add the following Environment Variables in Vercel Project Settings:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
   - `VITE_SUPABASE_PROJECT_ID`
3. Deploy — Vercel will run `npm run build` and serve `dist/`.
