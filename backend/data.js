const characters = require('./data/vocabulary-characters.json');
const hsk = require('./data/hsk-dictionary.json').words;
const STARTER = ['你', '好', '我', '是', '的', '不', '在', '有', '这', '人'];
const DEFAULT_EXERCISES = [
  { text:'你好', pinyin:'nǐ hǎo', meaning:'hello; hi', level:1 },
  { text:'谢谢', pinyin:'xiè xie', meaning:'thank you', level:1 },
  { text:'再见', pinyin:'zài jiàn', meaning:'goodbye', level:1 },
  { text:'请', pinyin:'qǐng', meaning:'please', level:1 },
  { text:'对不起', pinyin:'duì bu qǐ', meaning:'sorry', level:1 },
  { text:'没关系', pinyin:'méi guān xi', meaning:"it doesn't matter; it's okay", level:1 },
  { text:'我很好', pinyin:'wǒ hěn hǎo', meaning:'I am fine', level:1 },
  { text:'你好吗', pinyin:'nǐ hǎo ma', meaning:'how are you?', level:1 },
  { text:'我喜欢你', pinyin:'wǒ xǐ huān nǐ', meaning:'I like you', level:1 },
  { text:'我爱学习', pinyin:'wǒ ài xué xí', meaning:'I love studying', level:1 },
  { text:'中国', pinyin:'zhōng guó', meaning:'China', level:1 },
  { text:'中文', pinyin:'zhōng wén', meaning:'Chinese language', level:1 },
  { text:'学生', pinyin:'xué sheng', meaning:'student', level:1 },
  { text:'老师', pinyin:'lǎo shī', meaning:'teacher', level:1 },
  { text:'朋友', pinyin:'péng you', meaning:'friend', level:1 },
  { text:'今天', pinyin:'jīn tiān', meaning:'today', level:1 },
  { text:'明天', pinyin:'míng tiān', meaning:'tomorrow', level:1 },
  { text:'现在', pinyin:'xiàn zài', meaning:'now', level:1 },
  { text:'什么', pinyin:'shén me', meaning:'what', level:1 },
  { text:'为什么', pinyin:'wèi shén me', meaning:'why', level:2 },
  { text:'多少', pinyin:'duō shao', meaning:'how many; how much', level:1 },
  { text:'哪里', pinyin:'nǎ lǐ', meaning:'where', level:1 },
  { text:'可以', pinyin:'kě yǐ', meaning:'can; may', level:1 },
  { text:'不可以', pinyin:'bù kě yǐ', meaning:'cannot; may not', level:1 },
  { text:'我知道', pinyin:'wǒ zhī dào', meaning:'I know', level:1 },
  { text:'我不知道', pinyin:'wǒ bù zhī dào', meaning:"I don't know", level:1 },
  { text:'很高兴认识你', pinyin:'hěn gāo xìng rèn shi nǐ', meaning:'nice to meet you', level:2 },
  { text:'请再说一遍', pinyin:'qǐng zài shuō yí biàn', meaning:'please say it again', level:2 },
  { text:'这个多少钱', pinyin:'zhè ge duō shao qián', meaning:'how much is this?', level:2 },
  { text:'我听不懂', pinyin:'wǒ tīng bù dǒng', meaning:"I don't understand", level:2 },
];
function entryFor(text) {
  if (hsk[text]) return { text, pinyin: hsk[text][0], meaning: hsk[text][1], level: hsk[text][2] || null };
  if (characters[text]) return { text, pinyin: characters[text].pinyin, meaning: characters[text].meaning, level: null };
  return { text, pinyin: '', meaning: '', level: null };
}
module.exports = { characters, hsk, STARTER, DEFAULT_EXERCISES, entryFor };
