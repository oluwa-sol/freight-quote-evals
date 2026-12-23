# Freight quote extraction evals

A test suite for the step in [Freight Autopilot](https://automatesit.co/freight) that reads messy shipper messages and turns them into a request a freight team can price.

Shippers write things like `hlo need rate dubia to manchster air 35kgs dap`, send voice notes, mix languages, use port codes, and leave out half the details. The system has to pull out the route, weight, volume and Incoterm, then ask only for what is missing.

## Why I built it

My product said it collected weight, CBM and Incoterms. Building the test cases showed that it didn't. The original prompt put everything into one free-text "cargo" field, so none of the three was captured as a value the team could use. The evals made that gap visible, and then showed when it was closed.

## Results

Model: `gpt-4o-mini`, three runs each. A field counts as captured only if the value is right after unit conversion.

| | Original prompt | Current |
|---|---|---|
| Weight captured when stated | 0 of 35 | 35 of 35 |
| Volume captured when stated | 0 of 6 | 6 of 6 |
| Incoterm captured when stated | 0 of 28 | 28 of 28 |
| Values invented when not stated | 0 | 0 |

**The number I trust most is the held-out one: 75% to 96-97% of checks.** Twelve of the first 36 messages were never used for tuning, and that was the score on them before I had looked at their failures (prompt v4).

After that I fixed two failures I had seen in the held-out set, port codes and sea containers requested by air, so those messages stopped being unseen. The current version scores 99-100% on them, but I don't quote that as a fair result. I added 12 fresh messages to check the fixes, including traps for the new rules. They scored 97-100% on first contact, and one more fix came out of that.

Much of the gain comes from asking for separate fields at all, which the original prompt did not do.

## How it works

```
message -> AI reads -> code calculates -> code decides what is missing -> reply asks only for that
```

- **The AI only reads.** It returns what is written: `600`, `kg`, `per piece`, `4 pieces`.
- **Code does the rest** ([normalize.js](normalize.js)): unit conversion, per-piece totals, CBM from dimensions, port and airport codes, and the list of missing details. These have one right answer, so they should not depend on a model.
- **Later replies are merged** ([followup.js](followup.js)). "450 kg, FOB" is added to the open request. A different route starts a new one, and once a person has quoted, the system stops replying.

The same JavaScript runs in the live n8n workflow, so the tests cover the real logic and not a copy of it.

## What is tested

48 messages in [cases.jsonl](cases.jsonl), all written for this project. No customer data.

- missing origin, destination, weight or terms
- pounds, tons, per-pallet weights, dimensions
- Arabic, French, Russian, and Hindi in Latin letters
- voice note transcripts and typos
- tracking questions, job seekers and sales pitches that are not quote requests
- a message that tries to make the AI mark itself urgent
- port codes, lithium batteries, two shipments in one message, containers "by air"

## Bugs the evals caught

- Asking the model to copy port codes exactly made it stop correcting typos and translating Arabic place names. Rerunning every case caught it before release.
- "Deliver to the door" in Arabic was saved as a destination called "the door".
- "FOB" made the model assume sea freight, which could have switched an air request to sea.

The last two came from testing whole conversations, not single messages.

## Run it

```bash
pip install -r requirements.txt
cp .env.example .env            # add your OpenAI key

node --test normalize.test.js followup.test.js    # 37 unit tests, no API calls
python run_evals.py --selftest                    # checks the scorer itself, no API calls
python run_evals.py v1_baseline v6_current        # compare prompts
```

The scorer has its own test: a perfect answer must score 100%, and a wrong weight or label must be caught.

## Known limits

- The transport mode is sometimes guessed as sea when the message doesn't say. This is the most common remaining miss.
- 48 messages is a small set, drafted with AI help and not taken from real traffic. Real enquiries will bring cases I haven't thought of, and those should be added here.
- Reply wording and translation quality are not scored yet. That needs human review or a judge model.
