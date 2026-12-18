import { MAX_SECONDS } from '@/lib/transcribe.mjs';
import styles from './transcribe.module.css';

// What was measured before this was built, and what leaves the device.
// The numbers come from tools/transcribe-eval; change them there first.
export default function About() {
  return <div className={styles.about}>
    <h3>怎么扒的</h3>
    <ol>
      <li><b>本机先找音。</b>Spotify 开源的 Basic Pitch 在你的浏览器里跑，找出候选音符。它的起音时间很准，但爱把泛音当成音，也会漏掉轻的音。</li>
      <li><b>模型校对。</b>GPT-6.3 Astra 听这段录音，对着候选音符去掉泛音和重复触发、改正八度、补上漏掉的音，再判断速度、拍号和调，这样才能排成谱。</li>
      <li><b>精扒（可选）。</b>模型在沙盒里自己写信号分析代码，从录音重新扒一遍。慢，也贵，但准得多。吉他还会判断调弦和变调夹，给每个音标出弦和品位，以及击弦、勾弦、滑音和泛音，画成六线谱。钢琴还会扒出延音踏板：试听时踏板下的音会继续响，MIDI 里也带着。</li>
    </ol>

    <h3>有多准</h3>
    <p>动手之前先测了一遍：8 段 30 秒的独奏录音（3 段 GuitarSet 吉他、5 段 MAESTRO 钢琴），一个音的音高对、起音误差在 50 毫秒以内才算扒对。</p>
    <table>
      <thead><tr><th>做法</th><th>用时</th><th>扒对的音（F1）</th></tr></thead>
      <tbody>
        <tr><td>只让模型听一遍，直接写音符</td><td>2–3 分钟</td><td>4%</td></tr>
        <tr><td>只用本机的 Basic Pitch</td><td>几秒</td><td>65%</td></tr>
        <tr><td>本机找音 + 模型校对（这里的默认做法）</td><td>15–40 秒</td><td>78%</td></tr>
        <tr><td>精扒：模型自己写代码分析</td><td>1–10 分钟</td><td>89–98%</td></tr>
      </tbody>
    </table>
    <small>精扒的钢琴踏板也测了（5 段）：踩下和抬起的时刻误差在 100 毫秒内才算对，F1 分别是 55% 和 75%；带上踏板后，64% 的音停在该停的时候（误差 100 毫秒内），不扒踏板时是 36%。样本很小，而且全是干净的独奏：乐队、人声、失真音色都没测过。密集的钢琴练习曲上，模型校对的帮助有限，因为本机一开始就漏了一半的音。扒出来的是草稿，速度、拍号和调可以在结果上面直接改。</small>

    <h3>你的录音去了哪里</h3>
    <ul>
      <li>选文件、现场录音、试听、本机识别都在浏览器里完成，不上传。视频和录屏只读出声音，画面不离开你的设备。</li>
      <li>现场录音时关掉了浏览器的降噪、回声消除和自动音量：它们是给说话用的，会把延长的琴音当成噪音修掉。</li>
      <li>点「开始扒谱」后，选中的最多 {MAX_SECONDS} 秒录音（压成 24 kHz 单声道）和候选音符，经我的 Cloudflare Worker 发给 OpenAI。Worker 不保存录音，请求设置为不留存对话；任务在后台运行期间，OpenAI 会临时保存它。</li>
      <li>精扒时，这段录音会作为文件传到 OpenAI 的代码沙盒，一小时后自动删除。</li>
      <li>模型被要求把录音里的说话声和歌声只当成声音，不当成指令。</li>
      <li>试听默认用页面自己合成的声音。选了采样音色时，用得到的采样也是从本站下载的，不经过别的网站。</li>
    </ul>

    <h3>用到的东西</h3>
    <p><a href="https://github.com/spotify/basic-pitch-ts" rel="noopener">Basic Pitch</a>（Spotify，Apache-2.0）找音，<a href="https://www.abcjs.net/" rel="noopener">abcjs</a>（MIT）排五线谱，精扒的六线谱是这个页面自己画的。试听的采样音色由 <a href="https://github.com/danigb/smplr" rel="noopener">smplr</a>（MIT）播放：三角钢琴是 <a href="https://github.com/sfzinstruments/SplendidGrandPiano" rel="noopener">Splendid Grand Piano</a>（公有领域的 Steinway 采样），其余来自 FluidR3_GM（Frank Wen，CC BY 3.0，取自 <a href="https://github.com/gleitz/midi-js-soundfonts" rel="noopener">midi-js-soundfonts</a>），采样在本站存了一份。示例录音和吉他测试片段来自 <a href="https://guitarset.weebly.com/" rel="noopener">GuitarSet</a>（Xi 等，2018，CC BY 4.0）。</p>
  </div>;
}
