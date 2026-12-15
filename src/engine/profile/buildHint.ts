/** Class and ascendancy names a player might use when describing themselves. Names only, no game numbers. */
const CLASS_WORDS =
  /\b(warrior|mercenary|ranger|huntress|witch|sorceress|monk|druid|duelist|titan|warbringer|smith of kitava|witchhunter|gemling legionnaire|tactician|deadeye|pathfinder|amazon|ritualist|infernalist|blood mage|lich|stormweaver|chronomancer|disciple of varunastra|invoker|acolyte of chayula|shaman|oracle)\b/i;
const SELF = /\b(i['’]?m|i am|i play|i['’]?m playing|my build|my character|my (?:main|char)|playing a)\b/i;

/**
 * Does a question state the player's build (it names a class and talks about "I"/"my")? Used to offer
 * saving it as the build description. Deliberately conservative: a false offer is only a dismissable line.
 */
export function looksLikeBuildStatement(question: string): boolean {
  return question.length >= 15 && SELF.test(question) && CLASS_WORDS.test(question);
}
