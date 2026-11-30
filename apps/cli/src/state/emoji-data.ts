/**
 * A built-in emoji table for the free reaction picker: `emoji name words...`.
 * Beeper accepts any emoji as a reaction key, but a terminal has no native
 * picker, so this gives search-by-name; anything not listed can be typed or
 * pasted directly (see `searchEmoji`).
 */
const TABLE = `
😀 grinning smile happy
😃 smiley happy
😄 smile grin happy
😁 beaming grin
😆 laughing satisfied lol
😅 sweat smile nervous
😂 joy tears laugh lol
🤣 rofl rolling laughing
🙂 slight smile
🙃 upside down
😉 wink
😊 blush happy
😇 innocent angel
🥰 love hearts adore
😍 heart eyes love
🤩 star struck wow
😘 kiss blow
😋 yum delicious
😛 tongue
😜 wink tongue silly
🤪 zany crazy
🤗 hug
🤔 thinking hmm
🤨 raised eyebrow skeptical
😐 neutral
😑 expressionless
😶 no mouth silent
🙄 eye roll
😏 smirk
😒 unamused
😬 grimace awkward
😌 relieved
😔 pensive sad
😴 sleeping zzz
😷 mask sick
🤒 thermometer ill
🤯 mind blown exploding
🥳 party celebrate
😎 cool sunglasses
🤓 nerd
😕 confused
😟 worried
😮 open mouth wow surprised
😲 astonished
😳 flushed embarrassed
🥺 pleading puppy
😢 cry sad tear
😭 sob crying loud
😱 scream fear
😖 confounded
😞 disappointed
😤 triumph huff
😡 angry rage mad
🤬 cursing swearing
💀 skull dead dying
☠️ skull crossbones
💩 poop
🤡 clown
👻 ghost
👽 alien
🤖 robot
🙈 see no evil monkey
🙉 hear no evil monkey
🙊 speak no evil monkey
💛 yellow heart
❤️ red heart love
🧡 orange heart
💚 green heart
💙 blue heart
💜 purple heart
🖤 black heart
🤍 white heart
💔 broken heart
❣️ heart exclamation
💕 two hearts
💖 sparkling heart
💯 hundred perfect
💢 anger
💥 boom collision
💫 dizzy
💦 sweat droplets
🔥 fire lit hot
✨ sparkles
🌟 glowing star
⭐ star
🎉 tada party celebration
🎊 confetti
🎈 balloon
🎁 gift present
🏆 trophy win
🥇 gold medal first
👍 thumbs up like yes
👎 thumbs down dislike no
👌 ok perfect
🤌 pinched fingers
✌️ victory peace
🤞 fingers crossed luck
🤟 love you gesture
🤘 rock on
👈 point left
👉 point right
👆 point up
👇 point down
☝️ index up
✋ raised hand stop
🤚 raised back of hand
👋 wave hello bye
🤝 handshake deal
👏 clap applause
🙌 raising hands praise
👐 open hands
🤲 palms up
🙏 pray thanks please folded hands
💪 muscle strong flex
🫡 salute
🫶 heart hands
🫠 melting face
🥲 smiling tear
😮‍💨 exhale relief sigh
🤷 shrug
🤦 facepalm
🙋 raising hand
👀 eyes looking
🧠 brain
👑 crown
💎 gem diamond
☕ coffee
🍺 beer
🍻 cheers beers
🍕 pizza
🍔 burger
🍟 fries
🌮 taco
🍩 donut
🍪 cookie
🎂 birthday cake
🍿 popcorn
🐶 dog
🐱 cat
🐭 mouse
🦊 fox
🐻 bear
🐼 panda
🦄 unicorn
🐢 turtle
🐍 snake
🦋 butterfly
🌈 rainbow
☀️ sun
🌙 moon
⚡ lightning zap
❄️ snowflake
🌊 wave ocean
🚀 rocket launch
✅ check done yes
❌ cross no wrong
⚠️ warning
❓ question
❗ exclamation
💡 idea bulb
📌 pin
📎 paperclip
🔔 bell
🎵 music note
🎶 music notes
💤 sleep zzz
👑 crown king queen
🫂 hug people
🧿 nazar evil eye
`
export interface EmojiEntry {
  emoji: string
  name: string
}

export const EMOJI_TABLE: readonly EmojiEntry[] = TABLE.split('\n')
  .map((line) => line.trim())
  .filter((line) => line.length > 0)
  .map((line) => {
    const space = line.indexOf(' ')
    return { emoji: line.slice(0, space), name: line.slice(space + 1) }
  })
  // The table repeats nothing, but guard against a copy-paste duplicate.
  .filter((e, i, all) => all.findIndex((x) => x.emoji === e.emoji) === i)

/** Matches anything that is not plain ASCII, i.e. a typed or pasted emoji. */
const NON_ASCII = /[^\x00-\x7f]/

/** Results shown at once in the picker. */
export const EMOJI_SEARCH_LIMIT = 40

/**
 * Search the table by name. An empty query lists the table. A query that
 * contains a non-ASCII character is treated as a literal emoji the user typed
 * or pasted, and is offered first so *any* emoji can be used, listed or not.
 * `:shortcode:` colons are ignored.
 */
export function searchEmoji(query: string, limit = EMOJI_SEARCH_LIMIT): EmojiEntry[] {
  const trimmed = query.trim()
  const out: EmojiEntry[] = []
  if (NON_ASCII.test(trimmed)) out.push({ emoji: trimmed, name: 'as typed' })
  const words = trimmed
    .toLowerCase()
    .replace(/:/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !NON_ASCII.test(w))
  for (const entry of EMOJI_TABLE) {
    if (out.length >= limit) break
    if (out.some((o) => o.emoji === entry.emoji)) continue
    const hay = entry.name.toLowerCase()
    if (words.every((w) => hay.includes(w))) out.push(entry)
  }
  return out
}
