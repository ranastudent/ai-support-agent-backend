# How documents are processed

[Back to the README](../README.md)

1. The upload is checked and its text is read at once, so a file that cannot be used is refused with a reason. The original file is not kept.
2. The text is split into passages of about 450 tokens. A passage never spans two pages, and a CSV row stays in one piece. The token count is an estimate.
3. A job runner inside the API sends the passages to Gemini (`gemini-embedding-2`, 768 dimensions) and stores the vectors. Its state is in Postgres, so work that a restart interrupts continues without sending a passage twice. When Gemini is busy, the runner waits longer after each try, at most an hour, and gives up after about 25 hours. The daily limit of Gemini resets in that time.

The runner does not poll. It looks for work at startup and after an upload, because constant queries would keep the free database awake.

Limits: 10 MB and 100 pages per file, 300 passages per document, 20 documents per business, 10 uploads per hour per business and 3 at the same moment for everyone.

A PDF is read in a separate thread with a time limit and a memory limit, so a bad file cannot block or crash the API. Measured on Windows with the built server: a PDF of 9.9 MB with 100 pages raised its peak memory from 122 MB to 150 MB, three uploads at once to 179 MB, and a PDF made to use up memory was stopped at 409 MB. The free server has 512 MB.

**Do not upload private or personal information.** Google may use text sent to its free plan to improve its products.

Known limits: scanned PDFs are refused because there is no text recognition, and tables in a PDF become plain lines. Bengali text in a PDF is often read wrongly, because a PDF stores the letters in the order they are drawn. A TXT or CSV file keeps it correct. All documents share about 75 passages per minute, so one full document takes about 4 minutes and others wait for it.
