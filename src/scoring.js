export const DEFAULT_KEYWORDS = [
  "looking to commission", "need an artist", "looking for an artist",
  "looking for an illustrator", "can anyone recommend an artist",
  "need someone to draw", "looking for a character designer",
  "need an illustrator", "want to commission", "looking for a graphic designer",
  "need a logo designer", "need a book cover", "custom profile picture",
  "paid commission", "commission an artist",
  "furry artists", "furry artist", "furry art commission",
  "furry artist commission", "ref sheet commission",
  "character reference sheet", "character ref sheet",
  "fursona reference sheet", "looking for furry artist",
  "anyone know any furry artists", "need a fursona ref sheet",
  "looking for a web developer", "need a web developer", "website developer wanted",
  "need someone to build a website", "need someone to build an app",
  "looking for an app developer", "looking for a software developer",
  "hiring a freelance developer", "web development help", "looking for a ui ux designer"
];
export const DEFAULT_EXCLUDED = [
  "commissions open", "open for commissions", "taking commissions",
  "accepting commissions", "for hire", "dm for prices",
  "commissionsopen", "commission open", "commissions are open", "#artistsofbluesky"
];
export const DEFAULT_MIN_SCORE = 4;

// Keep user-added phrases while automatically adding new built-in discovery coverage.
export function mergeKeywords(saved, defaults = DEFAULT_KEYWORDS) {
  if (!Array.isArray(saved)) return defaults;
  // A short/custom query list is intentional (and is used by manual scan setups).
  // Only upgrade lists recognizably based on the previous built-in defaults.
  const legacyDefaults = defaults.filter((phrase) =>
    !["furry artists", "furry artist", "furry art commission", "furry artist commission",
      "ref sheet commission", "character reference sheet", "character ref sheet",
      "fursona reference sheet", "looking for furry artist",
      "anyone know any furry artists", "need a fursona ref sheet"].includes(phrase)
  );
  const normalized = new Set(saved.map((x) => String(x || "").trim().toLowerCase()));
  const legacyMatches = legacyDefaults.filter((phrase) => normalized.has(phrase.toLowerCase())).length;
  if (legacyMatches < 3) return saved;
  const out = [...saved];
  const seen = new Set(out.map((x) => String(x || "").trim().toLowerCase()));
  for (const phrase of defaults) {
    const key = String(phrase).trim().toLowerCase();
    if (!seen.has(key)) { seen.add(key); out.push(phrase); }
  }
  return out;
}

// Scoring weights: edit the numbers here to tune the app.
// strong: true marks a signal that can make a post HIGH intent (together with score 7+).
export const POSITIVE = [
    { re: /#(?:lookingforartist|artistwanted|commissionswanted|needanartist|artcommissionswanted)\b/i, w: 3, label: "client-style hashtag" },
  { re: /\b(?:looking|searching|hunting|seeking|wanting|want|need|needing|hiring)\b[^.!?\n]{0,25}\b(?:to commission|to hire|commission an?|commission some|hire an?|hire some)/i, w: 3, label: "says they want to commission or hire" },
  { re: /\b(?:looking\s+for|searching|seeking|hiring|need|needing|want|wanting)\b[^.!?\n]{0,40}\b(?:artist|illustrator|designer|animator|cover artist)\b/i, w: 5, strong: true, label: "looking for an artist or designer" },
  { re: /\b(?:commission(?:ing)?|hire|hiring)\b[^.!?\n]{0,40}\b(?:art|artwork|artist|illustrat\w*|draw\w*|design\w*|logo|portrait|oc|ocs|character|emotes?|vtuber|cover|animation|sketch)\b/i, w: 4, strong: true, label: "commission or hire tied to art or design work" },
  { re: /\bwho (?:takes|does|is taking|is open for) commissions\b/i, w: 3, label: "asking who takes commissions" },
  { re: /\b(?:looking for|searching for|seeking|in need of|need|needing|want|wanting|hiring|hunting for)\b[^.!?\n]{0,25}\b(?:someone|somebody|anyone|people|ppl)\b[^.!?\n]{0,20}\b(?:to|who can|that can|who could|who will)\s+(?:draw|design|illustrate|paint|animate|sketch|render|ink|colou?r)\w*/i, w: 5, strong: true, label: "looking for someone to draw or design" },
  { re: /\b(?:looking for|searching for|seeking|in need of|need|needing|want|wanting|hiring|hunting for)\b[^.!?\n]{0,25}\b(?:someone|somebody|anyone)\b[^.!?\n]{0,20}\b(?:who|that|to)\b[^.!?\n]{0,12}\b(?:make|makes|create|creates|do|does|can do)\b[^.!?\n]{0,30}\b(?:art|artwork|logos?|ocs?|characters?|pfps?|avatars?|emotes?|commissions?|portraits?|mascots?|covers?|banners?|posters?|designs?|illustrations?)\b/i, w: 5, strong: true, label: "looking for someone to make art or design" },
  { re: /\b(?:want|need|wanna|hoping|trying|looking) to get\b[^.!?\n]{0,40}\b(?:drawn|designed|illustrated|commissioned)\b/i, w: 4, strong: true, label: "wants to get something drawn or designed" },
  { re: /\bwho(?:'|’)?s\b[^.!?\n]{0,20}\b(?:open|taking|accepting|available)\b|\bany (?:artists?|illustrators?|designers?)\b[^.!?\n]{0,25}\b(?:open|taking|accepting|available)\b/i, w: 4, label: "asking which artists are open" },
  { re: /\b(?:anyone|anybody|someone|somebody|y(?:'|’)all|you|guys)\b[^.!?\n]{0,12}\b(?:know|knows|recommend)\b[^.!?\n]{0,40}\b(?:an?|any|good) (?:good |great |talented |affordable |cheap |furry |character |digital )*(?:artists?|illustrators?|designers?)\b|\bartist (?:recs?|recommendations?)\b/i, w: 5, strong: true, label: "asking for an artist recommendation" },
  { re: /\b(?:furry|fursona|character)\b[^.!?\n]{0,35}\b(?:ref(?:erence)?\s*sheet|character sheet)\b|\b(?:ref(?:erence)?\s*sheet|character sheet)\b[^.!?\n]{0,35}\b(?:furry|fursona|character)\b/i, w: 3, strong: true, label: "specific furry or character reference-sheet project" },
  { re: /\b(?:ref(?:erence)?\s*sheet|character sheet|fursona)\b[^.!?\n]{0,35}\bcommission\w*\b|\bcommission\w*\b[^.!?\n]{0,35}\b(?:ref(?:erence)?\s*sheet|character sheet|fursona)\b/i, w: 4, strong: true, label: "reference-sheet commission" },
  { re: /\b(?:dm|message|send)\b[^.!?\n]{0,12}\b(?:your|ur) (?:portfolios?|rates|prices|quotes?|examples|samples)\b/i, w: 3, label: "asks artists to send portfolio or rates" },
  { re: /\b(?:can|could|does) (?:anyone|someone|somebody)\b[^.!?\n]{0,30}\b(?:recommend|suggest|draw|design|make)\b/i, w: 3, label: "asking for recommendations or help" },
  { re: /\b(?:recommend(?:ations?)?|recs?|suggestions?)\b[^.!?\n]{0,40}\b(?:artist|illustrator|designer)\b/i, w: 3, label: "seeking recommendations" },
  { re: /(?:\b(?:paid|paying|budget|pay you|willing to pay|will pay|can pay|pay well)\b|[$£€]\s?\d)/i, w: 2, label: "mentions payment or budget" },
  { re: /\b(?:oc|ocs|character|fursona|vtuber|logo|book cover|cover art|profile picture|pfp|avatar|emotes?|mascot)\b/i, w: 1, label: "specific project type" },
  // Tech-service buyers: require a clear professional or project signal.
  { re: /\b(?:looking|searching|seeking|need|needing|want|wanting|hiring|recommend(?:ations?)?|recs?)\b[^.!?\n]{0,55}\b(?:web developers?|website developers?|software developers?|app developers?|freelance developers?|web designers?|ui\/ux designers?|ux designers?|product designers?|programmers?|developers?|development agencies)\b/i, w: 5, strong: true, label: "seeking a tech professional" },
  { re: /\b(?:build|create|develop|design|make)\b[^.!?\n]{0,45}\b(?:website|web ?site|landing page|web app|mobile app|booking app|software|saas|e-?commerce site|online store|portfolio site)\b|\b(?:website|web ?site|mobile app|web app|booking app|software|saas)\b[^.!?\n]{0,35}\b(?:built|developed|created|designed)\b/i, w: 4, strong: true, label: "specific website or software project" },
  { re: /\b(?:developer|programmer|web designer|ui\/ux designer|ux designer|development agency)\b[^.!?\n]{0,45}\b(?:paid|budget|rate|quote|contract|freelance|gig|project)\b|\b(?:paid|budget|rate|quote|contract|freelance|gig|project)\b[^.!?\n]{0,45}\b(?:developer|programmer|web designer|ui\/ux designer|ux designer)\b/i, w: 2, label: "tech project has commercial terms" }
];
export const NEGATIVE = [ 
  { re: /\b(?:created|made|drew|finished|completed)\b[^.!?\n]{0,80}\b(?:custom )?(?:fursona|character|reference|ref)\s*(?:reference )?sheets?\b|\b(?:reference|ref|character)\s*sheets?\b[^.!?\n]{0,45}\bfor @/i, w: -10, label: "completed artwork showcase, not a buyer request" },
  { re: /\bmade by me\b|\b(?:fursona|wolf|character)\s+(?:character\s+)?(?:reference|ref)\s+sheet\s*:/i, w: -10, label: "personal character-sheet showcase" },
  { re: /\b(?:commission|sketch commission|ref sheet commission|colour sketch commission|color sketch commission)\s+for\s+(?:@[A-Za-z0-9._-]+|[A-Z][A-Za-z0-9_]+\s+of the character)\b/i, w: -10, label: "completed commission showcase" },
  { re: /\b(?:mentor(?:ship)?|coach(?:ing)?|tutor(?:ing)?|teach(?:ing)?|accountability|critique|criticize|scrutinize|feedback|review|look over|sit over my shoulder|hold me accountable|keep me drawing|make me draw|watch me work)\b/i, w: -10, label: "seeking coaching or critique rather than a creative deliverable" },
    { re: /\binstead of (?:hiring|commissioning|paying)\b|\b(?:should|shouldn(?:'|’)?t|must|need to|have to)\s+(?:just\s+|simply\s+|really\s+)?(?:hire|pay|commission)\b/i, w: -10, label: "complaint or opinion about hiring artists" },
  { re: /\b(?:i|we) (?:already )?(?:found|hired|commissioned)\b|\bfound (?:an?|the) (?:amazing |great |good )?(?:artist|illustrator|designer)\b|\b(?:a few|few|couple of) days ago\b|\bi appreciate everyone\b|\bthank(?:s| you) (?:to )?(?:everyone|all)\b/i, w: -10, label: "already found someone or past request" },
  { re: /\bplan(?:ning|s)? (?:on|to) (?:hiring|hire|commission\w*)\b|\b(?:later|eventually|in the future)\b[^.!?\n]{0,25}\b(?:hire|hiring|commission)/i, w: -6, label: "planning to hire later, not now" },
  { re: /\b(?:update on|the guy|art director|disclosure|backlash|controvers\w*|outrage|disgust\w*|scandal|boycott|shame on)\b/i, w: -6, label: "news or opinion about someone else" },
  { re: /\b(?:gen ?ai|generative ai|ai art|ai-generated|ai generated)\b/i, w: -3, label: "AI-art discussion" },
    { re: /\b(?:if|when) (?:anyone|someone|somebody)\b[^.!?\n]{0,25}\b(?:looking|needs?|wants?|hiring)\b/i, w: -12, label: "conditional or hypothetical, not a request" },
  { re: /\blooking for (?:some |more )?(?:work|a job|jobs|clients|gigs|opportunities)\b/i, w: -12, label: "artist looking for work" },
  { re: /\b(?:was|were|had been|ended up)\b[^.!?\n]{0,15}\b(?:looking|searching|hiring)\b/i, w: -8, label: "telling a past story" },
  { re: /\b(?:commissions? (?:are )?(?:open|closed)|open for commissions|taking commissions|accepting commissions|available for (?:hire|commissions?)|for hire|dm (?:me )?for (?:prices|rates|commissions?))\b/i, w: -8, label: "artist advertising services" },
  { re: /\b(?:commission|hire) (?:me|us)\b|\bmy (?:commissions?|shop|store|etsy|ko-?fi|patreon)\b|\bget in touch\b|\blink in bio\b|\bi made these\b/i, w: -8, label: "artist promoting their own work" },
  { re: /\b(?:not|never|no longer|stopped|(?:don|doesn|didn|isn|aren|wasn|won|can)(?:'|’)?t)\b[^.!?\n]{0,15}\b(?:looking|searching|hiring|seeking|need|want)\b/i, w: -12, label: "says they are NOT looking" },
  { re: /\b(?:are you|are u|you(?:'|’)?re|you are|if you|if u|do you (?:need|want|have)|did you (?:need|want)|you can|you want|you need)\b[^.!?\n]{0,25}\b(?:looking|need|want|searching|hiring|commission|hire|order)\b/i, w: -12, label: "advice or meme addressed to readers" },
  { re: /\b(?:receiv\w+|getting|got)\b[^.!?\n]{0,20}\b(?:dms?|messages)\b|\b(?:in|into) my dms?\b[^.!?\n]{0,25}\b(?:asking|saying|telling|offering)\b|\bcomms? info\b|\bmy comms\b/i, w: -8, label: "artist talking about their own DMs or commissions" },
  { re: /\bnext time (?:i|we)\b|\bwhenever i (?:commission|hire)\b|\bevery time i (?:commission|hire)\b|\bme when i (?:commission|hire)\b/i, w: -8, label: "joke or hypothetical, not a real request" },
  { re: /\bwhat i want for (?:christmas|my birthday|the holidays)\b|\bwish ?list\b|\blist of artists\b|\bif (?:they|he|she|people|ppl) (?:did|asked|would|could)\b|\bi would (?:simply|just)\b/i, w: -8, label: "wishlist or hypothetical" },
  { re: /\b(?:after|once|when) (?:i|we) (?:finish|finished|get|have|save)\b|\bfinish\b[^.!?\n]{0,50}\bfirst\b|\bwe(?:'|’)?ll get there\b|\bone of these days\b/i, w: -5, label: "not ready yet, planning for later" },
  { re: /#commissions?open|#openforcommissions|#artistsonbluesky|#commissionsopen/i, w: -8, label: "commission-advertising hashtag" },
  { re: /\b(?:they|he|she|the company|the brand|the studio|the team)\b[^.!?\n]{0,30}\b(?:decided to|chose to|hired|commissioned)\b/i, w: -5, label: "about someone else's commission" },
  { re: /\bi(?:'|’)?d be down\b|\bi can (?:draw|do|make|design)\b|\bi(?:'|’)?d love to (?:draw|design|do)\b|\bi(?:'|’)?m an? (?:artist|illustrator|designer)\b/i, w: -6, label: "offering their own help" },
  { re: /\bcommission (?:you|them|him|her|your|their|this|that)\b/i, w: -4, label: "talking about a specific artist" },
  { re: /\b(?:can(?:'|’)?t (?:afford|warrant)|cannot afford|someday|one day|wish i could|once the holidays|when i have (?:the )?money)\b/i, w: -3, label: "not ready to hire yet" },
  { re: /\b(?:tutorial|how to draw|speed ?paint|time-?lapse|art tips)\b/i, w: -4, label: "tutorial or process content" },
  { re: /\b(?:currently|i'?m|i am|we'?re|we are)\s+(?:making|working on|drawing|creating|finishing)\b[^.!?\n]{0,100}\b(?:my|our)\s+(?:new\s+)?(?:character|fursona|ref(?:erence)? sheet|artwork)\b|\b(?:ref(?:erence)?\s*sheet|character sheet)\b[^.!?\n]{0,100}\bfor my new character\b/i, w: -10, label: "making or showcasing own character artwork" },
  { re: /\bcommission\s+for\s+(?:a\s+)?(?:ref(?:erence)?\s*sheet|character sheet)\b|\b(?:collab|collaboration)\b[^.!?\n]{0,70}\b(?:ych|commission art|commission)\b/i, w: -10, label: "completed commission or collaboration showcase" },
  { re: /\bref(?:erence)?\s*sheet\s+with\s+(?:a\s+)?(?:chibi\s+)?comm(?:ission)?\b/i, w: -10, label: "completed commission showcase" },
  { re: /\b(?:artist moots?|artist friends?|art friends?|artist groupchat|art n yap stream)\b/i, w: -10, label: "seeking artist friends, not a paid creative service" },
  { re: /\b(?:artist|illustrator|designer)\s+behind\s+(?:this|that|the)\s+(?:image|picture|art|drawing)\b|\btrying to find them\b/i, w: -10, label: "artist attribution search, not a hiring request" },
  { re: /\b(?:artist|illustrator|designer)\s+behind\s+[^.!?\n]{0,100}\b(?:used as a reference|perspective|reference)\b/i, w: -10, label: "artist attribution search, not a hiring request" },
  { re: /\bwhen commissioning an artist\b|\bdo you need a publisher\b|\bself-publish through your own accounts\b|\bour hire room is free\b/i, w: -10, label: "general advice or service promotion, not a buyer request" },
  { re: /\b(?:before|prior to)\s+(?:i|we)\s+(?:hire|commission|pay)\b[^.!?\n]{0,100}\b(?:artist|illustrator|designer)\b/i, w: -6, label: "considering a future hire after project validation" },
  { re: /\b(?:as an artist|for the coming year)\b[^.!?\n]{0,100}\b(?:what i need to do|my goals|art goals)\b/i, w: -8, label: "artist discussing personal goals" },
  { re: /\bwhat i need to do as an artist\b|\bponder(?:ing)? on what i need to do\b/i, w: -8, label: "artist reflecting on personal goals" },
  { re: /\bif i ever publish\b|\bwant this to be the artist photo\b/i, w: -10, label: "hypothetical photography joke, not a hiring request" },
  { re: /\bcurrently making a ref(?:erence)?\s*sheet for my\b/i, w: -10, label: "making own character reference sheet" },
  { re: /\bwouldn't be oppressed to (?:them )?hiring\b|\bwould not be oppressed to (?:them )?hiring\b/i, w: -10, label: "commentary about a hypothetical hire, not a personal request" },
  { re: /\bwouldn't be opposed to (?:them )?hiring\b|\bwould not be opposed to (?:them )?hiring\b/i, w: -10, label: "commentary about a hypothetical hire, not a personal request" },
  { re: /\bfreelance artist\b[^.!?\n]{0,120}\b(?:looking for more|collaborations?|projects?)\b|\bto anyone looking to hire an artist\b[^.!?\n]{0,100}\b(?:let'?s chat|reach out|contact me)\b/i, w: -10, label: "freelance artist self-promotion, not a buyer request" },
  { re: /\b(?:i (?:just )?(?:drew|painted|finished)|here(?:'|’)?s my|my (?:latest|new) (?:art|drawing|piece))\b/i, w: -3, label: "sharing own artwork" },
  { re: /\b(?:here(?:'|’)?s|here is)\s+(?:my\s+)?(?:new\s+)?(?:a\s+|an\s+)?(?:character\s+)?(?:reference sheet|ref sheet|poster|logo design)\b|\bmy latest (?:logo|poster|banner|flyer|graphic design)\b|\b(?:i|we) (?:finally )?commissioned an? (?:artist|illustrator|designer)\b|\b(?:ref(?:erence)? sheets?|character sheets?)\b[^.!?\n]{0,25}\b(?:are|look|seem)\s+(?:so )?(?:cool|cute|awesome|great)\b/i, w: -8, label: "showcase, completed commission, or artwork discussion" },
  { re: /\btattoo\s+artists?\b/i, w: -10, label: "physical tattoo service, not digital artwork" },
  { re: /\b(?:designer|artist)\s+(?:jacket|clothes|clothing|fashion|shoes|bag)\b|\b(?:jacket|clothing|fashion item)\b[^.!?\n]{0,30}\bdesigner\b/i, w: -10, label: "looking for a physical product, not a creative service" },
  { re: /\b(?:spotify|music)\b[^.!?\n]{0,35}\bartist\b|\bartist\b[^.!?\n]{0,35}\b(?:spotify|music to listen)\b/i, w: -10, label: "looking for music, not an artist service" },
  { re: /\b(?:lmao|lol|haha)\b[^.!?\n]{0,35}\b(?:nobody|no one|anyone)\s+can\b|\bpaid in exposure\b|\banyone\?\s+anyone\?/i, w: -10, label: "joke or sarcastic request" },
  { re: /\bhere i am\b|\bslots? open\b|\bopen slots\b|\bcommissions? open\b|\b(?:only|just)\s+(?:one|two|three|four|five|\d+)\s+slots?\s+(?:open|available)\b|\bthought about giving it a try\b/i, w: -10, label: "artist offering their own services" },
  { re: /\b(?:sorted this out|found someone|got someone|the position is filled|project is covered)\b/i, w: -10, label: "request already resolved" },
  { re: /\blooking for an? illustrator for your book\b|\bas a self-published author\b|\bi share (?:four|some|a few) places\b/i, w: -8, label: "educational post, not a hiring request" },
  { re: /\bwhenever i make a post looking for an? (?:artist|illustrator|designer)\b|\b(?:is this evil|is this bad)\b[^.!?\n]{0,40}\blooking for an? (?:artist|illustrator|designer)\b/i, w: -8, label: "general discussion about finding artists" },
  { re: /\b(?:calendar|calendars)\b[\s\S]{0,100}\b(?:links?|recommendations?|share)\b/i, w: -10, label: "asking for product links rather than hiring" },
  { re: /\b(?:is anyone|anyone) looking for an? (?:artist|illustrator|designer)\b[^.!?\n]{0,100}\b(?:i can|i could|i'm thinking|im thinking|thought about|i'd love to offer)\b/i, w: -12, label: "seller disguising an offer as a buyer question" },
  { re: /\b(?:i saw your post|saw your post)\b[^.!?\n]{0,100}\b(?:i'd love to|i would love to|happy to share|can share)\b/i, w: -8, label: "reply offering services to another buyer" },
  { re: /\b(?:vgen|artist) (?:code|invite code)\b|\b(?:vgen|artist) code\b/i, w: -10, label: "seeking an artist-platform invite, not hiring" },
  { re: /\b(?:prototype|proof of concept)\b[^.!?\n]{0,100}\b(?:eventually|maybe later|at some point)\b|\b(?:eventually|maybe later|at some point)\b[^.!?\n]{0,100}\b(?:involve|bring in|hire|commission)\b/i, w: -6, label: "possible future involvement, not a current hire" },
  { re: /\b(?:considering|thinking about) commissioning\b[^.!?\n]{0,70}\b(?:undecided|can't decide|cannot decide|choice paralysis|not sure)\b/i, w: -6, label: "undecided about commissioning" },
  { re: /\bmaybe looking for an? (?:artist|illustrator|designer)\b[^.!?\n]{0,60}\b(?:collab|collaborat)\w*/i, w: -6, label: "tentative collaboration rather than a committed hire" },
  { re: /\bneed someone to draw (?:this|that)(?:[.!?]|$)/i, w: -3, label: "vague request with no project detail" },
  { re: /\b(?:i'd|i would) be happy to share\b|\bshare (?:some |my |any )?(?:relevant )?(?:examples|portfolio|work)\b/i, w: -8, label: "offering a portfolio in response to another buyer" },
  { re: /\b(?:i'm thinking|im thinking|i thought about|i'm considering)\b[^.!?\n]{0,80}\b(?:offering|selling|taking commissions|doing commissions)\b/i, w: -10, label: "artist considering offering their own services" },
];

export function detectCategory(t) {
  if (/book cover|cover art|novel cover|cover illustrator/.test(t)) return "Book cover";
  if (/ui\s*\/\s*ux|\bux\b|user experience|user interface/i.test(t)) return "UI/UX design";
  if (/\b(?:web developer|website developer|web development|website development|web designer|website design|web design|landing page|web ?site|e-?commerce site)\b/.test(t)) return "Web development";
  if (/\b(?:app developer|app development|mobile app|booking app|software developer|software development|programmer|saas)\b/.test(t)) return "App and software development";
  if (/\blogo|branding|brand identity/.test(t)) return "Logo and branding";
  if (/graphic design|flyer|poster|banner|business card|thumbnail|social media post|instagram post/.test(t)) return "Graphic design";
  if (/\b(?:furry|fursona)\b/.test(t)) return "Furry art";
  if (/\b(?:oc|ocs|character|vtuber|pfp|profile picture|avatar|emotes?|ref(?:erence)?\s*sheet|character sheet)\b/.test(t)) return "Character art";
  if (/illustrat|artist|draw|commission/.test(t)) return "Illustration";
  return "Other";
}

// High needs a strong signal AND score 7+. Medium is 4+. Everything else is low.
const CLIENT_ASK = /\b(?:anyone|anybody|any artists?|someone|somebody|who(?:'|’)?s|who is)\b[^.!?\n]{0,30}\b(?:open|taking|accepting|available|for hire)\b/i;
const AD_NAME = /\b(?:comms?|commissions?)\s*(?:are\s*)?(?:open|available)\b|\bopen\s*for\s*(?:comms?|commissions?)\b|\bfor hire\b/i;

// ClientRadar is a buyer-lead finder: seller promotions and non-actionable discussion never enter the feed.
export function classifyLeadRole(text) {
  const t = String(text || "");

  // Coaching, critique and free-feedback requests are not buyers of creative deliverables.
  const nonBuyer = [
    /\b(?:mentor(?:ship)?|coach(?:ing)?|tutor(?:ing)?|teach(?:ing)?|accountability)\b/i,
    /\b(?:critique|criticize|scrutinize|feedback|review|look over|give me notes|tell me what(?:'|’)s wrong)\b/i,
    /\b(?:sit over my shoulder|hold me accountable|keep me drawing|make me draw|watch me work)\b/i,
    /\b(?:prototype|proof of concept)\b[^.!?\n]{0,100}\b(?:review|feedback|critique|look at|suggest changes)\b/i,
    /\b(?:maybe|possibly)\s+looking for\b[^.!?\n]{0,70}\b(?:collab|collaborat)\w*/i,
    /\bwhenever i make a post looking for\b/i,
    /\bthanks?\b[^.!?\n]{0,100}\b(?:sorted this out|found someone|responded positively)\b/i,
    /\b(?:i saw your post|saw your post)\b[\s\S]{0,220}\b(?:share|send)\b[^.!?\n]{0,45}\b(?:examples|portfolio|work)\b/i,
    /\b(?:vgen|artist)\s+(?:code|invite code)\b/i,
    /\b(?:calendar|calendars)\b[\s\S]{0,180}\b(?:links?|recommendations?|share)\b/i,
    /\blooking for an? illustrator for your book\b|\bas a self-published author\b/i,
    /\bneed someone to draw this[.!?]?\s*$/i,
    /\b(?:is this evil|is this bad)\b[^.!?\n]{0,70}\blooking for an? (?:artist|illustrator|designer)\b/i,
    /\b(?:i'?m thinking|im thinking|i thought about|i'?m considering)\b[^.!?\n]{0,100}\b(?:offering|selling|taking commissions|doing commissions)\b/i,
    /\bif i ever publish\b|\bwant this to be the artist photo\b/i,
    /\bcurrently making a ref(?:erence)?\s*sheet for my\b/i,
    /\bwouldn't be oppressed to (?:them )?hiring\b|\bwould not be oppressed to (?:them )?hiring\b/i,
    /\bwouldn't be opposed to (?:them )?hiring\b|\bwould not be opposed to (?:them )?hiring\b/i,
    /\bfreelance artist\b[^.!?\n]{0,120}\b(?:looking for more|collaborations?|projects?)\b/i,
    /\bto anyone looking to hire an artist\b[^.!?\n]{0,100}\b(?:let'?s chat|reach out|contact me)\b/i,
    /\b(?:currently|i'?m|i am|we'?re|we are)\s+(?:making|working on|drawing|creating|finishing)\b[^.!?\n]{0,100}\b(?:my|our)\s+(?:new\s+)?(?:character|fursona|ref(?:erence)? sheet|artwork)\b/i,
    /\b(?:ref(?:erence)?\s*sheet|character sheet)\b[^.!?\n]{0,100}\b(?:for my new character|for my oc|for my fursona)\b[^.!?\n]{0,100}\b(?:comic|manga|story|project)\b/i,
    /\bcommission\s+for\s+(?:a\s+)?(?:ref(?:erence)?\s*sheet|character sheet)\b/i,
    /\bref(?:erence)?\s*sheet\s+with\s+(?:a\s+)?(?:chibi\s+)?comm(?:ission)?\b/i,
    /\b(?:collab|collaboration)\b[^.!?\n]{0,70}\b(?:ych|commission art|commission)\b|\b(?:ych|commission art)\b[^.!?\n]{0,70}\b(?:collab|collaboration)\b/i,
    /\b(?:artist moots?|artist friends?|art friends?|artist groupchat|art n yap stream)\b/i,
    /\b(?:artist|illustrator|designer)\s+behind\s+(?:this|that|the)\s+(?:image|picture|art|drawing)\b/i,
    /\b(?:artist|illustrator|designer)\s+behind\s+[^.!?\n]{0,100}\b(?:used as a reference|perspective|reference)\b/i,
    /\b(?:found on|saw on)\s+(?:instagram|insta|twitter|x)\b[^.!?\n]{0,100}\b(?:find|identify|recognize)\s+(?:the )?artist\b/i,
    /\bwhen commissioning an artist\b|\bdo you need a publisher\b|\bself-publish through your own accounts\b/i,
    /\b(?:before|prior to)\s+(?:i|we)\s+(?:hire|commission|pay)\b[^.!?\n]{0,100}\b(?:artist|illustrator|designer)\b/i,
    /\b(?:as an artist|for the coming year)\b[^.!?\n]{0,100}\b(?:what i need to do|my goals|art goals)\b/i
  ];
  if (nonBuyer.some((re) => re.test(t))) return "uncertain";

  const seller = [
    /\b(?:my |our )?(?:commissions?|comms?)\s+(?:are\s+)?(?:open|closed|available)\b/i,
    /\b(?:i'?m|i am|we'?re|we are)\s+(?:now\s+)?(?:taking|accepting|opening)\s+(?:new\s+)?commissions?\b/i,
    /\b(?:slots?|commission slots?)\s+(?:are\s+)?(?:open|available|left)\b/i,
    /\b(?:dm|message)\s+(?:me|us)\s+for\s+(?:prices|rates|commissions?|a quote|(?:logo|poster|banner|flyer|graphic)\s+design\s+prices)\b/i,
    /\boffering\s+(?:graphic\s+)?design\s+services\b/i,
    /\bmy\s+(?:graphic\s+design\s+)?slots?\s+(?:are\s+)?(?:open|available|left)\b/i,
    /\b(?:commission|hire)\s+(?:me|us)\b/i,
    /\b(?:i|we)\s+(?:offer|sell|provide)\s+(?:(?:custom|graphic)\s+)?(?:art|artwork|design|graphic design|illustration|commissions?)(?:\s+services?)?\b/i,
    /\b(?:i|we)\s+(?:offer|sell|provide)\s+(?:custom\s+)?(?:character|furry|digital)\s+art\b/i,
    /\b(?:i|we)\s+(?:do|make|create)\s+(?:custom\s+)?(?:logos?|posters?|banners?|flyers?|thumbnails?|social media designs?)\b/i,
    /\b(?:my|our)\s+(?:commission sheet|commission info|price list|rates|vgen|ko-?fi shop)\b/i,
    /\b(?:commission|commissions|comms)\b[^.!?\n]{0,50}\b(?:i'?m|i am|we'?re|we are)\s+(?:offering|selling|providing)\b/i,
    /#(?:commissionsopen|openforcommissions|artistsonbluesky)\b/i
  ];
  if (seller.some((re) => re.test(t))) return "seller";

  const buyer = [
    /\b(?:looking|searching|seeking|hunting)\s+for\s+(?:an?\s+|some\s+|any\s+)?(?:furry\s+)?(?:artists?|illustrators?|designers?|developers?|programmers?)\b/i,
    /\b(?:need|want|wanna|would like)\s+(?:to\s+)?(?:commission|hire)\b/i,
    /\b(?:wanting|hoping|trying)\s+to\s+commission\b/i,
    /\bneed to take (?:pics|photos)\b[^.!?\n]{0,100}\b(?:have an artist|artist create)\b/i,
    /\b(?:want|need|looking)\s+to\s+get\b[^.!?\n]{0,50}\b(?:drawn|designed|made|built)\b/i,
    /\b(?:anyone|anybody|someone|somebody)\s+(?:know|knows|recommend|recommendation)\b[^.!?\n]{0,100}\b(?:artists?|illustrators?|designers?|developers?)\b/i,
    /\b(?:need|needs|looking for|seeking|hiring)\b[^.!?\n]{0,70}\b(?:artist|illustrator|designer|developer|programmer|logo|website|app|poster|banner|flyer|thumbnail|business card|brand identity|social media posts?)\b/i,
    /\b(?:need|needs|looking for|want|wanting|seeking|hiring)\b[^.!?\n]{0,45}\b(?:someone|somebody|anyone)\b[^.!?\n]{0,35}\b(?:to draw|draw|illustrate|paint|create|make|design|build|develop|animate|sketch)\b/i,
    /\b(?:need|want|looking for|seeking|hiring)\b[^.!?\n]{0,35}\b(?:someone|somebody)\s+to\s+(?:design|make|create)\b[^.!?\n]{0,50}\b(?:posters?|banners?|flyers?|thumbnails?|logos?|business cards?|social media posts?|brand identities)\b/i,
    /\b(?:looking|want|need)\s+to\s+hire\s+(?:someone|somebody|a|an)\b[^.!?\n]{0,45}\b(?:design|make|create)\b[^.!?\n]{0,35}\b(?:posters?|banners?|flyers?|thumbnails?|logos?|business cards?|social media posts?)\b/i,
    /\b(?:need|want|looking for|seeking|hiring)\b[^.!?\n]{0,35}\b(?:a |an )?(?:graphic )?designer\b[^.!?\n]{0,50}\b(?:to make|to create|to design|for)\b/i,
    /\bwho\s+(?:takes|does|is taking)\s+commissions\b/i,
    /\banyone\s+(?:open|taking|accepting)\s+commissions\b/i
  ];
  if (buyer.some((re) => re.test(t))) return "buyer";
  return "uncertain";
}

export function scorePost(text, cfg, meta) {
  const t = String(text || "");
  const role = classifyLeadRole(t);
  const lower = t.toLowerCase();
  // Hard-reject identifiable seller promotions. Keep the scoring engine as the
  // second-stage judge for unfamiliar wording: buyers do not always use a fixed
  // set of phrases, and strong positive/negative signals decide uncertain posts.
  if (role === "seller") return { skip: true, score: 0, intent: "low", reasons: ["seller promotion"], category: detectCategory(lower), role };
  // An account whose display name says "Comms Open" is an artist advertising, not a client.
  if (meta && AD_NAME.test(String(meta.author_name || ""))) return { skip: true, reason: "author advertises commissions in their name" };
  // "Anyone open for commissions?" is a client asking, so it must not hit the artist-advert filters.
  const clientAsk = CLIENT_ASK.test(t);
  if (!clientAsk) {
    for (const phrase of cfg.excluded) {
      if (phrase && lower.includes(String(phrase).toLowerCase())) {
        return { skip: true, reason: "excluded phrase: " + phrase };
      }
    }
  }
  let score = 0;
  let strong = false;
  const reasons = [];
  for (const r of POSITIVE) {
    if (r.re.test(t)) {
      score += r.w;
      reasons.push(r.label + " (+" + r.w + ")");
      if (r.strong) strong = true;
    }
  }
  for (const r of NEGATIVE) {
    if (clientAsk && r.label === "artist advertising services") continue;
    if (r.re.test(t)) { score += r.w; reasons.push(r.label + " (" + r.w + ")"); }
  }
  if (meta && meta.is_reply) { score -= 5; reasons.push("reply to another post (-5)"); }
  let intent = "low";
  if (strong && score >= 7) intent = "high";
  else if (score >= 4) intent = "medium";
  return { skip: false, score: score, intent: intent, reasons: reasons, category: detectCategory(lower), role };
}
