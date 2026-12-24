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
    <p><b>钢琴在电脑上走另一条路。</b>在电脑的 Chrome、Edge 和 Safari 里，钢琴的音符和延音踏板由一个专门为钢琴训练的模型 Transkun 来扒：它在你自己的显卡上跑，30 秒的录音几秒钟出结果，不上传，也不限次数。超过 30 秒的钢琴录音可以直接扒整首（最长 10 分钟），扒好的谱子连同录音存在你的浏览器里，下次打开还在。GPT-6.3 Astra 在这里是可选的：扒完之后可以点「自动识别」，让它听一遍，识别出速度、拍号和调（音符它不改），之后还可以精扒。只有这两步占每天的次数。手机、平板和 Firefox 上还是上面的三步：这个模型运行时要占大约 2 GB 内存，Firefox 里还没验证过。</p>

    <h3>有多准</h3>
    <p>动手之前先测了一遍：8 段 30 秒的独奏录音（3 段 GuitarSet 吉他、5 段 MAESTRO 钢琴），一个音的音高对、起音误差在 50 毫秒以内才算扒对。</p>
    <table>
      <thead><tr><th>做法</th><th>用时</th><th>扒对的音（F1）</th></tr></thead>
      <tbody>
        <tr><td>只让模型听一遍，直接写音符</td><td>2–3 分钟</td><td>4%</td></tr>
        <tr><td>只用本机的 Basic Pitch</td><td>几秒</td><td>65%</td></tr>
        <tr><td>本机找音 + 模型校对（默认做法；电脑上的钢琴见下表）</td><td>15–40 秒</td><td>78%</td></tr>
        <tr><td>精扒：模型自己写代码分析</td><td>1–10 分钟</td><td>89–98%</td></tr>
      </tbody>
    </table>
    <p>钢琴模型单独在那 5 段钢琴上比：</p>
    <table>
      <thead><tr><th>做法（只算 5 段钢琴）</th><th>用时</th><th>扒对的音（F1）</th></tr></thead>
      <tbody>
        <tr><td>只用本机的 Basic Pitch</td><td>几秒</td><td>60%</td></tr>
        <tr><td>本机找音 + 模型校对</td><td>15–40 秒</td><td>71%</td></tr>
        <tr><td>精扒：模型自己写代码分析</td><td>1–10 分钟</td><td>94%</td></tr>
        <tr><td>钢琴模型 Transkun，在浏览器里（电脑上的默认做法）</td><td>几秒</td><td>97%</td></tr>
      </tbody>
    </table>
    <small>钢琴模型的这个数字偏乐观：这 5 段来自 MAESTRO，而 Transkun 正是用同一批钢琴、同一个录音环境的其他录音训练出来的。手机录的、网上视频里的钢琴会差一些，差多少没有带标准答案的录音可以量。踏板也测了（同样 5 段，踩下和抬起的时刻误差在 100 毫秒内才算对）：钢琴模型的 F1 是 93% 和 92%，带上踏板后 94% 的音停在该停的时候；精扒是 55% 和 75%，64%。样本很小，而且全是干净的独奏：乐队、人声、失真音色都没测过。密集的钢琴练习曲上，模型校对的帮助有限，因为 Basic Pitch 一开始就漏了一半的音。扒出来的是草稿，速度、拍号和调可以在结果上面直接改。</small>

    <h3>你的录音去了哪里</h3>
    <ul>
      <li>选文件、现场录音、试听、本机识别都在浏览器里完成，不上传。视频和录屏只读出声音，画面不离开你的设备。</li>
      <li>钢琴模型也在你的浏览器里跑。它和运行它的程序从本站下载，第一次有几十 MB，之后浏览器会缓存。用它扒钢琴时，点「开始扒谱」或「扒整首」不会上传任何东西；只有你再点「自动识别」或精扒，录音才会发给 OpenAI：30 秒的那一段，整首的话是开头的 30 秒。</li>
      <li>现场录音时关掉了浏览器的降噪、回声消除和自动音量：它们是给说话用的，会把延长的琴音当成噪音修掉。</li>
      <li>其他情况下，点「开始扒谱」后，选中的最多 {MAX_SECONDS} 秒录音（压成 24 kHz 单声道）和本机找到的音符，经我的 Cloudflare Worker 发给 OpenAI。Worker 不保存录音，请求设置为不留存对话；任务在后台运行期间，OpenAI 会临时保存它。</li>
      <li>精扒时，这段录音会作为文件传到 OpenAI 的代码沙盒，一小时后自动删除。</li>
      <li>扒整首歌（暂时只对拿到专门链接的人开放；已经扒好的几首谁都能看）不一样：发出去的是整首录音，不止 {MAX_SECONDS} 秒；它作为文件放在 OpenAI 的代码沙盒里，两小时后自动删除。为了让你关掉页面再回来还能取到谱子，这一次的结果会先留在 OpenAI，等你的浏览器把谱子存好就删掉；一直没回来取的，OpenAI 会按它的默认做法保留至少 30 天。扒好的谱子和录音只存在你的浏览器里。整首歌没有每人的次数，只有所有人合用的每天几首。</li>
      <li>发给 OpenAI 的这几步，OpenAI 为了防止滥用还会另留一份日志，最多保存 30 天，里面可能包含这段录音和扒出来的结果。这是它对所有接口请求的默认做法，上面的设置改变不了。</li>
      <li>为了不被刷光，发给 OpenAI 的这几步每人每天有次数上限。Worker 为此只记当天用了几次，记在一个由日期和你的 IP 地址算出来的代号下面：不保存 IP 地址本身；代号每天都换，过期的会删掉。</li>
      <li>模型被要求把录音里的说话声和歌声只当成声音，不当成指令。</li>
      <li>试听默认用页面自己合成的声音。选了采样音色时，用得到的采样也是从本站下载的，不经过别的网站。</li>
    </ul>

    <h3>用到的东西</h3>
    <p><a href="https://github.com/spotify/basic-pitch-ts" rel="noopener">Basic Pitch</a>（Spotify，Apache-2.0）找音；钢琴模型是 <a href="https://github.com/Yujia-Yan/Transkun" rel="noopener">Transkun</a> 2.0.1（Yujia Yan、Frank Cwitkowitz、Zhiyao Duan，MIT），权重原样转换，由 <a href="https://onnxruntime.ai/" rel="noopener">ONNX Runtime Web</a>（Microsoft，MIT）运行；<a href="https://www.abcjs.net/" rel="noopener">abcjs</a>（MIT）排五线谱，精扒的六线谱是这个页面自己画的。试听的采样音色由 <a href="https://github.com/danigb/smplr" rel="noopener">smplr</a>（MIT）播放：三角钢琴是 <a href="https://github.com/sfzinstruments/SplendidGrandPiano" rel="noopener">Splendid Grand Piano</a>（公有领域的 Steinway 采样），其余来自 FluidR3_GM（Frank Wen，CC BY 3.0，取自 <a href="https://github.com/gleitz/midi-js-soundfonts" rel="noopener">midi-js-soundfonts</a>），采样在本站存了一份。示例录音和吉他测试片段来自 <a href="https://guitarset.weebly.com/" rel="noopener">GuitarSet</a>（Xi 等，2018，CC BY 4.0）；钢琴测试片段来自 MAESTRO（CC BY-NC-SA 4.0），只用来打分，没有放在这个网站上。</p>
  </div>;
}
