import { t } from '../i18n/i18n';
import manifest from '../../ranking-manifest.json';

const entry = manifest.ranking_entries[0]!;
export const RANKING_CONFIG = Object.freeze({
  gameSlug: entry.game_slug,
  canonicalUrl: globalThis.location?.origin === 'https://chameleonjp.com'
    ? 'https://chameleonjp.com/takkeu/' : manifest.canonical_url,
  clientVersion: manifest.client_version,
  legacyClientVersion: 'takkeu-web-ranking-1',
  previousClearClientVersion: 'takkeu-web-clear-1',
  previousClearFinishRpc: 'finish_takkeu_clear_play_v1',
  previousHallRpc: 'register_takkeu_hall_v1',
  guestClientVersion: 'takkeu-web-ranking-1',
  releaseId: 'takkeu-20261023-01',
  nameKey: manifest.player_name.storage_key,
  startKey: 'takkeu.ranking.start.v3',
  pendingKey: 'takkeu.ranking.pending.v1',
  guestPendingKey: 'takkeu.guest-starts.v1',
  startRpc: manifest.play_count.rpc,
  guestStartRpc: manifest.play_count.guest_rpc,
  finishRpc: 'finish_game_play_v1',
  finishWithLossRpc: 'finish_takkeu_play_v2',
  clearFinishRpc: 'finish_takkeu_clear_play_v2',
  hallRpc: 'register_takkeu_hall_v2',
  hallListRpc: 'get_takkeu_hall_v2',
  scoreRpc: manifest.submission.rpc,
  topRpc: 'get_best_score_ranking',
  positionRpc: manifest.player_position.rpc,
  progressRpc: 'report_takkeu_progress_v1',
  timeoutMs: manifest.submission.timeout_ms,
  minScore: entry.score_min,
  maxScore: entry.score_max,
  maxNameLength: manifest.player_name.max_length,
  rankingUrl: (globalThis.location?.origin === "https://chameleonjp.com" ? `https://chameleonjp.com/chameleonjp_lab/ranking.html?game=${encodeURIComponent(entry.game_slug)}` : `https://chameleonjp-lab.github.io/chameleonjp_lab/ranking.html?game=${encodeURIComponent(entry.game_slug)}`),
  supabaseUrl: 'https://mlpnjgezrnhdxsxolyzj.supabase.co',
  publishableKey: "sb_publishable_drzcy0v97knU6FgjqSgBHw_0A9XPdFM",
});

function validShareScore(score: number): boolean {
  return Number.isFinite(score) && Number.isInteger(score) && score >= 0;
}

const SHARE_TAGS = '#タッケウ #ゲーム制作';

function shareUrl(text: string, url?: string): string {
  const params = new URLSearchParams({ text });
  if (url) params.set('url', url);
  return `https://twitter.com/intent/tweet?${params}`;
}

export function scoreShareUrl(score: number, cleared = false, hallNumber?: number): string | null {
  if (!validShareScore(score) || (cleared && score !== 3500)) return null;
  const ordinal = cleared && Number.isSafeInteger(hallNumber) && hallNumber! > 0 ? `\n${t('殿堂登録 第{number}号', { number: hallNumber! })}` : '';
  const body = cleared ? t('タッケウ3500ラリー、ゲームクリア！{ordinal}\n3500ラリーの殿堂入りに挑戦しよう！\n{tag}\n{url}', { ordinal, tag: '', url: '' })
    : t('タッケウで{score}ラリー達成！\nあなたは何ラリーできるかな？\n{tag}\n{url}', { score, tag: '', url: '' });
  return shareUrl(`${body.trimEnd()}\n${RANKING_CONFIG.canonicalUrl}\n${SHARE_TAGS}`);
}

export function homeShareUrl(_bestScore: number): string {
  const body = t('タップ＆ドラッグで遊べる卓球ゲーム「タッケウ」！\n何ラリーつなげられる？ {tag}', { tag: '' });
  return shareUrl(`${body.trimEnd()}\n${SHARE_TAGS}`, RANKING_CONFIG.canonicalUrl);
}
