import { unzipSync } from 'fflate';
import {
  isBuildId, githubHeaders, REPO_API, findArtifact, sanitizeDisposition
} from '../../_lib.js';

const MAX_ARTIFACT_BYTES = 80 * 1024 * 1024; // Pages Functions are memory-limited

function textError(message, status) {
  return new Response(message, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export async function onRequestGet(context) {
  const { params, env } = context;
  const buildId = params && params.id;

  if (!isBuildId(buildId)) return textError('Invalid build id', 400);
  if (!env.GITHUB_PAT) return textError('Download service is not configured', 500);

  try {
    const headers = githubHeaders(env.GITHUB_PAT);

    // Extract the .exe from the Actions artifact ZIP.
    return artifactDownload(REPO_API, buildId, headers);
  } catch {
    return textError('Download is temporarily unavailable', 502);
  }
}

async function artifactDownload(repo, buildId, headers) {
  const artifact = await findArtifact(repo, buildId, headers);
  if (!artifact) return textError('Installer not found for this build', 404);
  if (artifact.size_in_bytes > MAX_ARTIFACT_BYTES) {
    return textError('Build artifact is too large to serve through this endpoint', 413);
  }

  const zipRes = await fetch(`${repo}/actions/artifacts/${artifact.id}/zip`, { headers });
  if (!zipRes.ok) return textError('Failed to fetch the build artifact', 502);

  let unzipped;
  try {
    unzipped = unzipSync(new Uint8Array(await zipRes.arrayBuffer()));
  } catch {
    return textError('Failed to decompress the build artifact', 500);
  }

  const exeName = Object.keys(unzipped).find((name) => name.toLowerCase().endsWith('.exe'));
  if (!exeName) return textError('EXE not found inside the build artifact', 500);

  const exeData = unzipped[exeName];
  return new Response(exeData, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.microsoft.portable-executable',
      'Content-Disposition': `attachment; filename="${sanitizeDisposition(exeName)}"`,
      'Content-Length': String(exeData.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*'
    }
  });
}
