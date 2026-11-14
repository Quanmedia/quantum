// Generuje grupę testową i wypisuje URL-e skrawków (JSON na stdout).
// Uruchamiane przez vite-node, żeby działały aliasy "@/".
import { generateIdentity, exportSeed } from "@/crypto/keys";
import { buildManifest, computeGroupId } from "@/crypto/manifest";
import { buildShardUrl } from "@/crypto/shardUrl";

const [, , baseUrl, relay, ...slugs] = process.argv;
const ids = slugs.map(() => generateIdentity());
const manifest = buildManifest({ slugs, identities: ids, relays: [relay] });
const out: Record<string, string> = {};
for (let i = 0; i < slugs.length; i++) {
  out[slugs[i]] = await buildShardUrl(
    { v: 1, kind: "quantum-shard", mySlug: slugs[i], mySeed: exportSeed(ids[i]), manifest },
    baseUrl,
  );
}
console.log(JSON.stringify({ groupId: computeGroupId(manifest), urls: out }));
