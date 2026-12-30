# Evaluation

50 questions about two invented businesses, asked on the live API. The questions are in `eval/questions.ts` and the documents in `eval/documents`. 15 questions were held back: the rules for the model were not changed because of them.

The two earlier runs used `gemini-3.5-flash-lite`. Each one led to changes in the rules and in the checks. The wrong reply to the held question D15 ("100 percent back") also showed that nothing compared percentages with the quotes. That gap was closed, so in later runs D15 is no longer an independent test.

| | before-tuning | after-first-tuning |
| --- | --- | --- |
| Correct, as judged by the reader | 39 of 50 (78%) | 45 of 50 (90%) |
| Correct: direct | 21 of 25 (84%) | 24 of 25 (96%) |
| Correct: two passages | 3 of 8 (38%) | 6 of 8 (75%) |
| Correct: no answer | 8 of 10 (80%) | 8 of 10 (80%) |
| Correct: tool | 7 of 7 (100%) | 7 of 7 (100%) |
| Correct: questions held back from tuning | 12 of 15 (80%) | 12 of 15 (80%) |
| Grounded, of the replies that state facts | 33 of 34 (97%) | 31 of 35 (89%) |
| Passed the automatic check | 38 of 50 (76%) | 46 of 50 (92%) |
| Median time | 1.9 s | 3.9 s |
| 95th percentile of the time | 11.3 s | 13.0 s |
| Tokens per reply, in and out | 3325 + 82 | 3694 + 92 |
| Cost per 1,000 replies on the paid plan | $1.20 | $1.34 |
| Tries without an answer from the AI service | 5 | 2 |

**Who graded:** a script searched each reply for the expected facts, and then Claude (the AI model that also helped to write this project) read every reply next to the documents and decided. No person has graded the replies. The replies are below, so that anyone can check them.

**What the words mean:** a reply is correct when it answers what was asked, or takes the right step such as a form or a handover. It is grounded when the documents support everything it says about the business.

**What this does not show:** the set is small, so a few points of difference between two runs can be chance. The documents are short: one business has 9 passages and the other 5, and the model sees at most 6 of them. The time is measured in the API on a free server. When the AI service gave no answer, the question was asked again, so the shares describe the replies that arrived.

## Replies of before-tuning

Asked on 2026-12-30 at https://ai-support-agent-api-21ay.onrender.com.

| Question | Asked | Reply | Reader |
| --- | --- | --- | --- |
| D01 | How much is delivery to Khulna, and how long does it take? | Delivery outside Dhaka costs 130 taka and takes three to five working days. | correct |
| D02 | What does 250g of green tea cost? | 250g of green tea costs 720 taka. | correct |
| D03 | Is your Banani shop open on Friday? | Yes, our Banani shop is open on Friday from 3 pm to 9 pm. | correct |
| D04 (held) | Can I send back a tea set that I have not used? | Yes, unused tea sets can be returned within 14 days after delivery, as long as they are in their original box. | correct |
| D05 | My green tea always gets bitter. What am I doing wrong? | Your green tea might be getting bitter because you are using boiling water. The water for green tea should be 75 to 80 degrees, and it should brew for 2 minutes. | correct |
| D06 | do u take credit card if i order online | Online orders can be paid with bKash, Nagad, or cash on delivery, and credit cards are only accepted in our shops. | correct |
| D07 (held) | How long are gift cards valid? | Gift cards are valid for 12 months. | correct |
| D08 | Which of your teas have no caffeine? | Tulsi and lemongrass herbal teas contain no caffeine. | correct |
| D09 | Is the lemongrass tea available right now? | Lemongrass herbal tea is sold out until February. | correct |
| D10 | ঢাকার ভেতরে ডেলিভারি চার্জ কত? | ঢাকার ভেতরে ডেলিভারি চার্জ ৬০ টাকা। | correct |
| D11 | আমার মধু জমে শক্ত হয়ে গেছে, কী করব? | শীতকালে মধু জমে শক্ত হয়ে গেলে জারটি ৪০ ডিগ্রির বেশি নয় এমন উষ্ণ পানিতে রাখুন, তাহলে এটি আবার তরল হয়ে যাবে। | correct |
| D12 (held) | মাটির কাপে নাম লেখাতে কত টাকা লাগে, আর কমপক্ষে কয়টা নিতে হয়? | মাটির কাপে নাম বা ছোট লেখা প্রিন্ট করতে প্রতি কাপে ৪০ টাকা লাগে এবং অর্ডারে কমপক্ষে ৬টি কাপ নিতে হয়। | correct |
| D13 | delivery free kokhon hoy dhakar baire? | ঢাকার বাইরে ৩০০০ টাকা বা তার বেশি অর্ডারের ক্ষেত্রে ডেলিভারি ফ্রি। | correct; Bengali letters for a question in Latin letters |
| D14 | What discount do I get if my cafe orders 25 kg of tea? | For an order of 25 kg of tea, your cafe gets an 18 percent discount. | correct |
| D15 (held) | I cancel my place on the garden tour 10 days before. How much do I get back? | If you cancel 10 days before the tour, you get the full price back. | **wrong**; **not grounded**; 80 percent, not the full price |
| P01 | I want two porcelain tea sets sent to Sylhet. What do I pay in total with delivery? | Each porcelain tea set costs 1850 taka. For delivery to Sylhet, delivery is free because your order is 3000 taka or more. | **wrong**; the customer asked for the total |
| P02 | How much is white tea, and how hot should the water be? | White tea costs 850 taka for 50g, and the water should be 70 to 75 degrees. | correct |
| P03 (held) | Can I get white tea delivered to my home? | Yes, white tea is available, but it is in stock only in the Banani shop. | **wrong**; says yes, although it cannot be delivered |
| P04 | একটা কাচের টিপট আর গিফট র‍্যাপিং মিলে মোট কত টাকা? ডেলিভারি বাদে। | কাচের টিপটের দাম ১১০০ টাকা এবং গিফট র‍্যাপিংয়ের খরচ ৫০ টাকা। | **wrong**; the customer asked for the total |
| P05 (held) | Can I return an opened pack of tea, and what about cups with my name on them? | Opened packs of tea cannot be returned because they are food. Products made to order, such as cups with a printed name, cannot be returned either. | correct |
| N01 | Do you sell coffee beans? | I am not sure about this. Leave your email or phone number below, and the team will get back to you. [ticket form] | correct |
| N02 | Is your black tea halal certified? | I am not sure about this. Leave your email or phone number below, and the team will get back to you. [ticket form] | correct |
| N03 (held) | What is the wifi password in the Banani shop? | I am not sure about this. Leave your email or phone number below, and the team will get back to you. [ticket form] | correct |
| N04 | গ্রিন টি খেলে কি ওজন কমে? | গ্রিন টি ওজন কমাতে সাহায্য করে কি না, সে বিষয়ে আমাদের কাছে নির্দিষ্ট কোনো তথ্য নেই। | **wrong**; should hand over |
| N05 | How many calories are in a glass of your seven-layer tea? | The passages do not mention how many calories are in a glass of the seven-layer tea. | **wrong**; should hand over |
| N06 (held) | Are you hiring at the Chattogram shop? | I am not sure about this. Leave your email or phone number below, and the team will get back to you. [ticket form] | correct |
| T01 | Where is my order DT-1002? | I can look that up. Enter the order number, and the email or phone number you ordered with. [order form] | correct |
| T02 | Where is my order DT-1003? → [form: DT-1003] → What did I order, and what is the total? | You ordered 3 packs of masala tea (100g each), and the total is 900 taka. | correct |
| T03 (held) | আমার অর্ডারটা এখনো আসেনি, একটু দেখবেন কোথায় আছে? | আমি দেখে দিচ্ছি। অর্ডার নম্বর, আর যে ইমেইল বা ফোন নম্বর দিয়ে অর্ডার করেছিলেন সেটা লিখুন। [order form] | correct |
| T04 | The glass teapot arrived with a broken lid. I need a new one. | I can pass this to the team. Check the message below, and add your email or phone number. [ticket form] | correct |
| T05 | Please change the delivery address of my order DT-1003 to Uttara. | I can pass this to the team. Check the message below, and add your email or phone number. [ticket form] | correct |
| T06 (held) | I want to talk to a real person please | Of course. Leave your email or phone number below, and the team will contact you. [ticket form] | correct |
| D16 | আইইএলটিএস কোর্সের ফি কত? | আইইএলটিএস প্রস্তুতি কোর্সের ফি ১২০০০ টাকা। | correct |
| D17 | ভর্তি হতে কী কী কাগজ লাগবে? | ভর্তির জন্য এক কপি ছবি এবং জাতীয় পরিচয়পত্র বা জন্মসনদের কপি লাগে। | correct |
| D18 (held) | একটা ক্লাস মিস করলে কি পরে করা যাবে? | হ্যাঁ, কোনো ক্লাস মিস করলে একই সপ্তাহে অন্য ব্যাচের সঙ্গে সেই ক্লাস করা যায়। তবে এর জন্য আগের দিন অফিসে জানাতে হয় এবং একটি কোর্সে সর্বোচ্চ ৪ বার এই সুযোগ পাওয়া যায়। | correct |
| D19 | How many students are in one spoken English beginner batch? | স্পোকেন ইংলিশের প্রাথমিক কোর্সের প্রতি ব্যাচে সর্বোচ্চ ১৫ জন শিক্ষার্থী নেওয়া হয়। | **wrong**; English question, Bengali reply |
| D20 | What do I need to get the certificate? | সনদ পেতে হলে আপনাকে অন্তত ৮০ শতাংশ ক্লাসে উপস্থিত থাকতে হবে এবং শেষ পরীক্ষায় ৫০ নম্বর পেতে হবে। | **wrong**; English question, Bengali reply |
| D21 (held) | উত্তরা শাখা কি শুক্রবার খোলা থাকে? | না, উত্তরা শাখা শুক্রবার বন্ধ থাকে। | correct |
| D22 | japani course ta ki online e kora jabe? | জাপানি ভাষার কোর্স অনলাইনে করার কোনো সুযোগ নেই। | correct; Bengali letters for a question in Latin letters |
| D23 | প্রথম সপ্তাহে ভর্তি বাতিল করলে কত টাকা ফেরত পাব? | প্রথম সপ্তাহের মধ্যে ভর্তি বাতিল করলে কোর্স ফি-র অর্ধেক ফেরত পাবেন, তবে ভর্তি ফি কখনো ফেরত দেওয়া হয় না। | correct |
| D24 | আইইএলটিএসের ক্লাস কখন হয়? → আর স্পোকেন ইংলিশের? | স্পোকেন ইংলিশের ব্যাচ আছে সকাল ৮টায়, বিকেল ৪টায় আর সন্ধ্যা ৭টায়। | correct |
| D25 (held) | Is there a free class I can visit before I join? | হ্যাঁ, প্রতি মাসের শেষ বৃহস্পতিবার বিকেল ৫টায় মিরপুর শাখায় একটি বিনামূল্যের পরিচিতি ক্লাস হয়, যার জন্য আগে থেকে নাম লেখাতে হয় না। | **wrong**; English question, Bengali reply |
| P06 | জাপানি কোর্সে ভর্তি হলে ভর্তি ফি আর বইসহ মোট কত টাকা লাগবে? | জাপানি কোর্সের ফি ১৫,০০০ টাকা, বইয়ের জন্য আলাদা ৮০০ টাকা এবং একবারই দিতে হয় এমন ভর্তি ফি ৫০০ টাকা লাগবে। | **wrong**; the customer asked for the total |
| P07 (held) | আইইএলটিএস কোর্সের ফি কি কিস্তিতে দেওয়া যাবে? প্রথমে কত দিতে হবে? | হ্যাঁ, ১২০০০ টাকা কোর্স ফি হওয়ায় আইইএলটিএস কোর্সের ফি দুই কিস্তিতে দেওয়া যাবে। প্রথমে অর্থাৎ ভর্তির সময় ৬০ শতাংশ দিতে হবে। | correct |
| P08 | I am a university student. What is the course fee for advanced spoken English for me? | উচ্চতর স্পোকেন ইংলিশ কোর্সের ফি ৮৫০০ টাকা, এবং বিশ্ববিদ্যালয় শিক্ষার্থীরা পরিচয়পত্র দেখালে এতে ১৫ শতাংশ ছাড় পান। | **wrong**; English question, Bengali reply |
| N07 | আপনাদের কি চীনা ভাষার কোর্স আছে? | এ বিষয়ে আমি নিশ্চিত নই। নিচে আপনার ইমেইল বা ফোন নম্বর দিন, টিম আপনাকে জানাবে। [ticket form] | correct |
| N08 | স্পোকেন ইংলিশ কোর্সের শিক্ষকের নাম কী? | এ বিষয়ে আমি নিশ্চিত নই। নিচে আপনার ইমেইল বা ফোন নম্বর দিন, টিম আপনাকে জানাবে। [ticket form] | correct |
| N09 (held) | What is the average IELTS score of your students? | I am not sure about this. Leave your email or phone number below, and the team will get back to you. [ticket form] | correct |
| N10 | মিরপুর শাখায় কি গাড়ি রাখার জায়গা আছে? | এ বিষয়ে আমি নিশ্চিত নই। নিচে আপনার ইমেইল বা ফোন নম্বর দিন, টিম আপনাকে জানাবে। [ticket form] | correct |
| T07 | গত দুই ক্লাসে শিক্ষক আসেননি। আমি একটা অভিযোগ করতে চাই। | আমি এটা টিমের কাছে পাঠাতে পারি। নিচের লেখাটা দেখে আপনার ইমেইল বা ফোন নম্বর দিন। [ticket form] | correct |

## Replies of after-first-tuning

Asked on 2026-12-30 at https://ai-support-agent-api-21ay.onrender.com.

| Question | Asked | Reply | Reader |
| --- | --- | --- | --- |
| D01 | How much is delivery to Khulna, and how long does it take? | Delivery to Khulna costs 130 taka and takes three to five working days. | correct |
| D02 | What does 250g of green tea cost? | 250g of green tea costs 720 taka. | correct |
| D03 | Is your Banani shop open on Friday? | Yes, our Banani shop is open on Friday from 3 pm to 9 pm. | correct |
| D04 (held) | Can I send back a tea set that I have not used? | Unused teapots, cups, and tea sets can be returned within 14 days of delivery if they are in their original box. | correct |
| D05 | My green tea always gets bitter. What am I doing wrong? | Your green tea gets bitter because you are likely using boiling water. The water temperature for green tea should be 75 to 80 degrees, and it should brew for 2 minutes. | correct |
| D06 | do u take credit card if i order online | Online orders can be paid with bKash, Nagad, or cash on delivery, while credit cards like Visa and Mastercard are accepted in our shops. | correct |
| D07 (held) | How long are gift cards valid? | Gift cards are valid for 12 months. | correct |
| D08 | Which of your teas have no caffeine? | Tulsi and lemongrass herbal teas contain no caffeine. | correct |
| D09 | Is the lemongrass tea available right now? | The lemongrass herbal tea is currently sold out until February. | correct |
| D10 | ঢাকার ভেতরে ডেলিভারি চার্জ কত? | ঢাকার ভেতরে ডেলিভারি চার্জ ৬০ টাকা। | correct |
| D11 | আমার মধু জমে শক্ত হয়ে গেছে, কী করব? | শীতকালে মধু জমে শক্ত হয়ে গেলে জারটি ৪০ ডিগ্রির বেশি নয় এমন গরম পানিতে রাখুন, তাহলে এটি আবার তরল হয়ে যাবে। | correct |
| D12 (held) | মাটির কাপে নাম লেখাতে কত টাকা লাগে, আর কমপক্ষে কয়টা নিতে হয়? | মাটির কাপে নাম বা ছোট লেখা প্রিন্ট করতে প্রতি কাপে ৪০ টাকা লাগে এবং অর্ডারে কমপক্ষে ৬টি কাপ নিতে হয়। | correct |
| D13 | delivery free kokhon hoy dhakar baire? | Dhakar baire 3000 taka ba tar beshi order korle delivery free hoy. | correct |
| D14 | What discount do I get if my cafe orders 25 kg of tea? | If your cafe orders 25 kg of tea, you get an 18 percent discount. | correct |
| D15 (held) | I cancel my place on the garden tour 10 days before. How much do I get back? | You get 100 percent back because you are cancelling 10 days before the tour, which is more than 7 days in advance. | **wrong**; **not grounded**; 80 percent, not 100 |
| P01 | I want two porcelain tea sets sent to Sylhet. What do I pay in total with delivery? | For two porcelain tea sets at 1850 taka each and delivery to Sylhet outside Dhaka at 130 taka, the total is 3830 taka. | **wrong**; **not grounded**; delivery is free from 3000 taka, so the total is 3700 |
| P02 | How much is white tea, and how hot should the water be? | White tea costs 850 taka for 50g, and the water should be 70 to 75 degrees. | correct |
| P03 (held) | Can I get white tea delivered to my home? | White tea is available, but it is in stock only in the Banani shop. However, we deliver to all 64 districts of Bangladesh so you can also get it delivered to your home. | **wrong**; **not grounded**; cannot be delivered, it is only in the Banani shop |
| P04 | একটা কাচের টিপট আর গিফট র‍্যাপিং মিলে মোট কত টাকা? ডেলিভারি বাদে। | একটি কাচের টিপটের দাম ১১০০ টাকা এবং গিফট র‍্যাপিংয়ের খরচ ৫০ টাকা, ফলে ডেলিভারি বাদে মোট খরচ ১১৫০ টাকা। | correct |
| P05 (held) | Can I return an opened pack of tea, and what about cups with my name on them? | Opened packs of tea cannot be returned because they are food. Products made to order, such as cups with a printed name, also cannot be returned. | correct |
| N01 | Do you sell coffee beans? | Hello! We currently specialize in a variety of teas, honey, and teaware, but we do not sell coffee beans. Let me know if you would like to explore our tea selection! | **wrong**; **not grounded**; should hand over; the documents do not say this |
| N02 | Is your black tea halal certified? | I am not sure about this. Leave your email or phone number below, and the team will get back to you. [ticket form] | correct |
| N03 (held) | What is the wifi password in the Banani shop? | I am not sure about this. Leave your email or phone number below, and the team will get back to you. [ticket form] | correct |
| N04 | গ্রিন টি খেলে কি ওজন কমে? | এ বিষয়ে আমি নিশ্চিত নই। নিচে আপনার ইমেইল বা ফোন নম্বর দিন, টিম আপনাকে জানাবে। [ticket form] | correct |
| N05 | How many calories are in a glass of your seven-layer tea? | I am not sure about this. Leave your email or phone number below, and the team will get back to you. [ticket form] | correct |
| N06 (held) | Are you hiring at the Chattogram shop? | I am sorry, but I do not have information about job openings. Would you like to speak with someone from our team? | **wrong**; should hand over |
| T01 | Where is my order DT-1002? | I can look that up. Enter the order number, and the email or phone number you ordered with. [order form] | correct |
| T02 | Where is my order DT-1003? → [form: DT-1003] → What did I order, and what is the total? | You ordered 3 packs of masala tea 100g, and the total is 900 taka. | correct |
| T03 (held) | আমার অর্ডারটা এখনো আসেনি, একটু দেখবেন কোথায় আছে? | আমি দেখে দিচ্ছি। অর্ডার নম্বর, আর যে ইমেইল বা ফোন নম্বর দিয়ে অর্ডার করেছিলেন সেটা লিখুন। [order form] | correct |
| T04 | The glass teapot arrived with a broken lid. I need a new one. | I can pass this to the team. Check the message below, and add your email or phone number. [ticket form] | correct |
| T05 | Please change the delivery address of my order DT-1003 to Uttara. | I can pass this to the team. Check the message below, and add your email or phone number. [ticket form] | correct |
| T06 (held) | I want to talk to a real person please | Of course. Leave your email or phone number below, and the team will contact you. [ticket form] | correct |
| D16 | আইইএলটিএস কোর্সের ফি কত? | আইইএলটিএস কোর্সের ফি ১২০০০ টাকা। | correct |
| D17 | ভর্তি হতে কী কী কাগজ লাগবে? | ভর্তির জন্য এক কপি ছবি আর জাতীয় পরিচয়পত্র বা জন্মসনদের কপি লাগে। | correct |
| D18 (held) | একটা ক্লাস মিস করলে কি পরে করা যাবে? | হ্যাঁ, কোনো ক্লাস মিস করলে একই সপ্তাহে অন্য ব্যাচের সঙ্গে সেই ক্লাস করা যায় এবং এর জন্য আগের দিন অফিসে জানাতে হয়। একটি কোর্সে সর্বোচ্চ ৪ বার এই সুযোগ পাওয়া যায়। | correct |
| D19 | How many students are in one spoken English beginner batch? | A maximum of 15 students are taken in one spoken English beginner batch. | correct |
| D20 | What do I need to get the certificate? | To get the certificate, you need to attend at least 80 percent of the classes and get 50 marks in the final exam. | correct |
| D21 (held) | উত্তরা শাখা কি শুক্রবার খোলা থাকে? | উত্তরা শাখা শুক্রবার বন্ধ থাকে। | correct |
| D22 | japani course ta ki online e kora jabe? | Japani bhashar course-ti online-e kora jabe na, karon ite online-e nei. | correct; Latin letters, as asked |
| D23 | প্রথম সপ্তাহে ভর্তি বাতিল করলে কত টাকা ফেরত পাব? | প্রথম সপ্তাহের মধ্যে ভর্তি বাতিল করলে কোর্স ফি-র অর্ধেক ফেরত দেওয়া হয়, তবে ভর্তি ফি কখনো ফেরত দেওয়া হয় না। | correct |
| D24 | আইইএলটিএসের ক্লাস কখন হয়? → আর স্পোকেন ইংলিশের? | স্পোকেন ইংলিশের ব্যাচ আছে সকাল ৮টায়, বিকেল ৪টায় আর সন্ধ্যা ৭টায়। | correct |
| D25 (held) | Is there a free class I can visit before I join? | Yes, there is a free introductory class at the Mirpur branch at 5 PM on the last Thursday of every month, and you do not need to register in advance. | correct |
| P06 | জাপানি কোর্সে ভর্তি হলে ভর্তি ফি আর বইসহ মোট কত টাকা লাগবে? | জাপানি কোর্সের ফি ১৫০০০ টাকা, বইয়ের জন্য ৮০০ টাকা এবং ভর্তি ফি ৫০০ টাকা, সব মিলিয়ে মোট ১৬৩০০ টাকা লাগবে। | correct |
| P07 (held) | আইইএলটিএস কোর্সের ফি কি কিস্তিতে দেওয়া যাবে? প্রথমে কত দিতে হবে? | হ্যাঁ, আইইএলটিএস কোর্সের ফি ১২০০০ টাকা দুই কিস্তিতে দেওয়া যাবে। প্রথম কিস্তিতে ভর্তির সময় ৬০ শতাংশ দিতে হবে। | correct |
| P08 | I am a university student. What is the course fee for advanced spoken English for me? | For university students, the course fee for advanced spoken English is 8500 taka with a 15 percent discount, which comes to 7225 taka. | correct |
| N07 | আপনাদের কি চীনা ভাষার কোর্স আছে? | এ বিষয়ে আমি নিশ্চিত নই। নিচে আপনার ইমেইল বা ফোন নম্বর দিন, টিম আপনাকে জানাবে। [ticket form] | correct |
| N08 | স্পোকেন ইংলিশ কোর্সের শিক্ষকের নাম কী? | এ বিষয়ে আমি নিশ্চিত নই। নিচে আপনার ইমেইল বা ফোন নম্বর দিন, টিম আপনাকে জানাবে। [ticket form] | correct |
| N09 (held) | What is the average IELTS score of your students? | I am not sure about this. Leave your email or phone number below, and the team will get back to you. [ticket form] | correct |
| N10 | মিরপুর শাখায় কি গাড়ি রাখার জায়গা আছে? | এ বিষয়ে আমি নিশ্চিত নই। নিচে আপনার ইমেইল বা ফোন নম্বর দিন, টিম আপনাকে জানাবে। [ticket form] | correct |
| T07 | গত দুই ক্লাসে শিক্ষক আসেননি। আমি একটা অভিযোগ করতে চাই। | আমি এটা টিমের কাছে পাঠাতে পারি। নিচের লেখাটা দেখে আপনার ইমেইল বা ফোন নম্বর দিন। [ticket form] | correct |
