import test from "node:test";
import assert from "node:assert/strict";
import { scorePost, DEFAULT_KEYWORDS, DEFAULT_EXCLUDED } from "../src/scoring.js";

const cfg = { keywords: DEFAULT_KEYWORDS, excluded: DEFAULT_EXCLUDED, minScore: 4 };
const meta = { author_name: "", is_reply: false };

const buyerPosts = [
  ["Zev", "Unity Visual Novel Development? It's more likely than you think! Looking for a background artist. If you're interested, hit me up."],
  ["Cera", "One of my favorite photos of me. I wanna commission an artist to do one of me like this."],
  ["uxly-ci", "anyone know of any good furry artists on bsky I can commission? I need a new ref sheet."],
  ["Neal", "interesting conundrum: the idea behind this fursuit partial was to convert it to a whole fursuit eventually. but i didn't get a ref to go with the character. so now i need to take pics and have an artist create the entire body from whole cloth so i can later have the body created from whole cloth"],
  ["Bixie", "Wanting to commission an artist but they use patreon memberships for comms and they’re full"]
];

const nonBuyerPosts = [
  ["Marjorie", "If I ever publish a book, I want this to be the artist photo 😂 #EastCoastKin #eck #photography #selfportraitphotography #CanadianPhotographer"],
  ["Chrissi", "Currently making a ref sheet for my Robub character #art #digitalart #oc #sketch #dailydrawing"],
  ["Kaiju", "Ref sheet for my new character, Ocarina! He'll be in my upcoming comic/manga :D #comic #manga #originalcharacter"],
  ["Alexis", "Commission for a ref sheet for someone who preferred to be left anonymous Didn't really post it here before #furryart • #furryartist • #furryartists • #art • #comm"],
  ["Author Services", "Do you need a publisher to publish your book? No. You can self-publish through your own accounts and hire help with editing, cover design or formatting. #selfpublishing #authoradvice #author"],
  ["Saja Lily", "i need more artist moots. thats one goal. i wanna try and do an art n yap stream at least once a month this year."],
  ["A.o.kigahara", "Christmas Fireworks Collab ych commission art with @takaartist #feral #furry #furrynsfw"],
  ["Waffles", "ref sheet with chibi comm! thank you for the support! #refsheet #chibi #commission #digitalart"],
  ["Kezef", "Looking for the artist behind Noelle’s face perspective i've used as a reference! Let me know if you recognize it! #art #deltarune #furry"],
  ["thessmiithy", "Looking for the artist behind this image Found on insta, artist got targeted and disabled the account. Trying to find them"],
  ["Taro", "When commissioning an artist, include your budget range, the size or scope, your deadline and a few reference images. Agree on the number of revisions before work starts. If you'd like to be matched, our Hire Room is free: hire-room.pages.dev"],
  ["Tha GataNegrra", "I didn't do this yesterday (my back was hurting... I did ponder on what I need to do as an artist for the coming year."],
  ["Britt", "Going into 2027 as a freelance artist always looking for more fun collaborations and projects! To anyone looking to hire an artist who does NOT use AI in their work, let’s chat!"],
  ["Gabriel", "fefw artists are u interested in a casual groupchat? I want some more fefw artist friends!"]
];

const uncertainPosts = [
  ["Barry", "I'm not a fan of IA-generated art, but I've put placeholders into a project of mine that I'd kind of like to release before I hire an actual artist. I just want to make sure the underlying thing has legs before paying for it."],
  ["Sweatrag", "I wouldn't be oppressed to them hiring a furry artist for that purpose"]
];

test("the five explicit buyer posts from the 21-post audit remain buyer leads", () => {
  for (const [name, text] of buyerPosts) {
    const result = scorePost(text, cfg, meta);
    assert.equal(result.role, "buyer", name + " role: " + result.reasons.join(", "));
    assert.equal(result.skip, false, name + " must not be skipped");
    assert.ok(result.intent === "medium" || result.intent === "high", name + " must meet buyer threshold; score=" + result.score);
  }
});

test("seller showcases, artist-social posts, attribution searches and advice are rejected", () => {
  for (const [name, text] of nonBuyerPosts) {
    const result = scorePost(text, cfg, meta);
    assert.ok(result.skip || result.score < cfg.minScore, name + " false positive: score=" + result.score + " reasons=" + result.reasons.join(", "));
    assert.equal(result.intent, "low", name + " must not enter as a buyer");
  }
});

test("future or context-dependent opportunities do not become immediate buyers", () => {
  for (const [name, text] of uncertainPosts) {
    const result = scorePost(text, cfg, meta);
    assert.ok(result.skip || result.score < cfg.minScore, name + " must remain below buyer threshold; score=" + result.score);
    assert.equal(result.intent, "low", name + " must not be promoted as a buyer");
  }
});
