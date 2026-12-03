// Run in the console of the signed-in AIRD upload page.
(async function publishUploadedExperiments() {
  const runKey = Symbol.for('aird.publishUploadedExperiments.running');
  if (window[runKey]) {
    console.warn('已有一批实验正在处理。');
    return;
  }
  window[runKey] = true;

  const workflow = {
    DRAFT: ['submit-review', 'PENDING_REVIEW'],
    PENDING_REVIEW: ['approve', 'APPROVED'],
    APPROVED: ['publish', 'COMPLETED'],
  };
  const labels = { DRAFT: '草稿', PENDING_REVIEW: '待审核', APPROVED: '已审核' };
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
  });

  class ApiError extends Error {
    constructor(response, payload) {
      super(payload?.message ?? `平台接口返回 HTTP ${response.status}`);
      this.status = response.status;
    }
  }

  async function request(path, body, csrf) {
    const options = { credentials: 'same-origin', cache: 'no-store', redirect: 'error' };
    if (body !== undefined) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrf };
      options.body = JSON.stringify(body);
    }
    const response = await fetch(`/api/v1${path}`, options);
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.code !== 'SUCCESS') {
      throw new ApiError(response, payload);
    }
    return payload.data;
  }

  function isCandidate(job, cutoff, end) {
    const uploadedAt = Date.parse(job.createdAt);
    return job.status === 'COMPLETED' && job.experimentId && job.sourceFileId
      && uploadedAt >= cutoff && uploadedAt <= end;
  }

  async function preview(jobs, account, cutoff, end) {
    const candidates = [];
    const seen = new Set();
    for (const job of jobs) {
      if (!isCandidate(job, cutoff, end) || seen.has(job.experimentId)) continue;
      const path = `/experiments/${encodeURIComponent(job.experimentId)}`;
      try {
        const detail = await request(`${path}/edit-model`);
        const summary = detail.summary;
        if (summary.id !== job.experimentId || summary.versionNo !== 1
          || detail.sourceFileId !== job.sourceFileId || detail.editModel?.importProcessingMode !== 'CONTENT_ONLY'
          || !Object.hasOwn(workflow, summary.status)) continue;
        const audit = await request(`${path}/audits`);
        const creation = audit.find(entry => entry.action === 'CREATED');
        if (creation?.operatorName !== account.username) continue;
        seen.add(job.experimentId);
        candidates.push({ job, path, summary });
      } catch (error) {
        if (error.status === 401) throw error;
        console.warn(`[无法核对] ${job.sourceFileName}`, error.message);
      }
    }
    return candidates;
  }

  async function publish(candidate, csrf) {
    let { summary } = candidate;
    while (summary.status !== 'COMPLETED') {
      const [action, expectedStatus] = workflow[summary.status];
      const result = await request(`${candidate.path}/${action}`, { revision: summary.revision }, csrf);
      summary = result.summary;
      if (summary.id !== candidate.job.experimentId || summary.versionNo !== 1 || summary.status !== expectedStatus) {
        throw new Error('平台返回的实验或状态与预期不一致。');
      }
    }
  }

  try {
    const account = await request('/auth/me');
    if (!account?.userId || !account.organizationId || !account.username) {
      throw new Error('请在已登录的 AIRD 页面运行脚本。');
    }
    const input = window.prompt(`当前账号 ${account.username}。处理最近多少分钟上传的文件？`, '60');
    if (input === null) return;
    const minutes = Number(input);
    const end = Date.now();
    const cutoff = end - minutes * 60_000;
    if (!Number.isSafeInteger(minutes) || minutes < 1 || !Number.isFinite(new Date(cutoff).getTime())) {
      throw new Error('请输入正整数分钟数。');
    }

    console.info('正在核对已导入的文件。');
    const jobs = await request('/experiment-imports');
    const candidates = await preview(jobs, account, cutoff, end);
    if (!candidates.length) {
      window.alert('所选时间内没有当前账号可处理的无模板导入实验。');
      return;
    }
    console.table(candidates.map(({ job, summary }) => ({
      文件: job.sourceFileName,
      实验编号: summary.experimentNo,
      上传时间: dateFormat.format(Date.parse(job.createdAt)),
      状态: labels[summary.status],
    })));
    const files = candidates.slice(0, 8).map(({ job }) => job.sourceFileName).join('\n');
    const more = candidates.length > 8 ? '\n其余文件见控制台列表。' : '';
    if (!window.confirm(`账号 ${account.username}。确认审核并发布以下 ${candidates.length} 份实验？\n\n${files}${more}`)) return;

    const { token } = await request('/auth/csrf');
    if (!token) throw new Error('无法获取操作令牌，请刷新页面后重试。');
    let published = 0;
    let failed = 0;
    let stopped = false;
    for (const candidate of candidates) {
      const current = await request('/auth/me');
      if (current?.userId !== account.userId || current.organizationId !== account.organizationId) {
        console.warn('当前登录账号已切换，批量发布已停止。');
        stopped = true;
        break;
      }
      try {
        await publish(candidate, token);
        published += 1;
        console.info(`[已发布] ${candidate.job.sourceFileName}`);
      } catch (error) {
        failed += 1;
        console.error(`[未完成] ${candidate.job.sourceFileName}`, error.message);
        if (error.status === 401) {
          stopped = true;
          break;
        }
      }
    }
    const unprocessed = candidates.length - published - failed;
    const result = `已发布 ${published} 份，失败 ${failed} 份，未处理 ${unprocessed} 份。`;
    console.info(result);
    window.alert(stopped ? `批量发布已停止。${result}` : result);
  } catch (error) {
    console.error('批量发布已停止。', error);
    window.alert(`批量发布已停止。${error.message}`);
  } finally {
    delete window[runKey];
  }
})();
