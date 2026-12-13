import { parentPort, workerData } from 'node:worker_threads'
import type { ClusterResult, TerrainCluster, VectorDoc } from './EmbeddingService'
import { cosineSimilarity } from './vectorMath.ts'

function cluster(docs: VectorDoc[], minClusterSize: number): ClusterResult {
  if (docs.length === 0) {
    return { clusters: [], orphanCards: [], computedAt: Date.now() }
  }

  const n = docs.length
  // targetCount 下限为 2（而非 4）：n=4 时 floor(4/8)=0，旧公式 max(4,0)=4 →
  // maxClusterSize=ceil(4/4)=1，每簇最多 1 个成员无法合并 → 全部成 orphan → 0 clusters。
  // 改为 max(2,...) 后 n=4 → targetCount=2, maxClusterSize=max(2,2)=2，可两两合并。
  const targetCount = Math.max(2, Math.min(12, Math.floor(n / 8)))
  const maxClusterSize = Math.max(minClusterSize, Math.ceil(n / targetCount))
  const dimensions = docs[0].vector.length

  // 贪心凝聚聚类。距离矩阵与聚类中心都用类型化数组：
  // 640 张卡原先每次删除/编辑都要在主进程跑 8s（n² 的字符串键 Map、每次距离两遍开方），
  // 期间全部 IPC 停摆，表现为删除卡片后卡死 5~8 秒。同一算法换成平铺 Float64Array 后
  // 实测 8.2s → 0.27s，聚类成员与孤儿卡完全一致。
  const centroids = new Float64Array(n * dimensions)
  const norms = new Float64Array(n)
  for (let i = 0; i < n; i += 1) {
    const vector = docs[i].vector
    let normSum = 0
    for (let k = 0; k < dimensions; k += 1) {
      const value = vector[k]
      centroids[i * dimensions + k] = value
      normSum += value * value
    }
    norms[i] = Math.sqrt(normSum)
  }

  // Cosine distance（中心已缓存范数，只算点积）
  const distance = (a: number, b: number): number => {
    const denominator = norms[a] * norms[b]
    if (denominator === 0) return 1
    let dot = 0
    const offsetA = a * dimensions
    const offsetB = b * dimensions
    for (let k = 0; k < dimensions; k += 1) {
      dot += centroids[offsetA + k] * centroids[offsetB + k]
    }
    return 1 - dot / denominator
  }

  const members: number[][] = Array.from({ length: n }, (_, i) => [i])
  const alive = new Uint8Array(n).fill(1)
  let aliveCount = n

  // 平铺距离矩阵：distCache[a * n + b]（a < b 时写在上三角，读取时归一化下标）
  const distCache = new Float64Array(n * n)
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      distCache[i * n + j] = distance(i, j)
    }
  }

  while (aliveCount > targetCount) {
    let bestDist = Infinity
    let bestA = -1
    let bestB = -1
    for (let a = 0; a < n; a += 1) {
      if (!alive[a]) continue
      const sizeA = members[a].length
      const row = a * n
      for (let b = a + 1; b < n; b += 1) {
        if (!alive[b]) continue
        // Skip if merged cluster would be too large
        if (sizeA + members[b].length > maxClusterSize) continue
        const d = distCache[row + b]
        if (d < bestDist) {
          bestDist = d
          bestA = a
          bestB = b
        }
      }
    }
    if (bestA === -1) break

    const sizeA = members[bestA].length
    const sizeB = members[bestB].length
    const total = sizeA + sizeB
    const weightA = sizeA / total
    const weightB = sizeB / total
    let normSum = 0
    const offsetA = bestA * dimensions
    const offsetB = bestB * dimensions
    for (let k = 0; k < dimensions; k += 1) {
      const value = centroids[offsetA + k] * weightA + centroids[offsetB + k] * weightB
      centroids[offsetA + k] = value
      normSum += value * value
    }
    norms[bestA] = Math.sqrt(normSum)
    members[bestA].push(...members[bestB])
    alive[bestB] = 0
    aliveCount -= 1

    for (let idx = 0; idx < n; idx += 1) {
      if (!alive[idx] || idx === bestA) continue
      const key = idx > bestA ? bestA * n + idx : idx * n + bestA
      distCache[key] = distance(bestA, idx)
    }
  }

  // Build result
  const resultClusters: TerrainCluster[] = []
  const orphanCards: string[] = []

  for (let idx = 0; idx < n; idx += 1) {
    if (!alive[idx]) continue
    const memberIndexes = members[idx]
    const centroid = Array.from(centroids.subarray(idx * dimensions, (idx + 1) * dimensions))
    if (memberIndexes.length < minClusterSize) {
      for (const mi of memberIndexes) orphanCards.push(docs[mi].id.replace(/^card_/, ''))
      continue
    }

    const memberDocs = memberIndexes.map(i => docs[i])
    let totalSim = 0, pairCount = 0
    for (let i = 0; i < memberDocs.length; i++) {
      for (let j = i + 1; j < memberDocs.length; j++) {
        totalSim += cosineSimilarity(memberDocs[i].vector, memberDocs[j].vector)
        pairCount++
      }
    }
    const cohesion = pairCount > 0 ? totalSim / pairCount : 1

    const cardSimilarities: Record<string, number> = {}
    let bestLabel = '', bestSim = -1
    for (const doc of memberDocs) {
      const cardId = doc.id.replace(/^card_/, '')
      const sim = cosineSimilarity(centroid, doc.vector)
      cardSimilarities[cardId] = sim
      if (sim > bestSim) { bestSim = sim; bestLabel = doc.fields.title || cardId }
    }

    resultClusters.push({
      id: `cluster-${resultClusters.length}`,
      label: bestLabel,
      centroid,
      cardIds: memberDocs.map(d => d.id.replace(/^card_/, '')),
      cohesion,
      cardSimilarities,
    })
  }

  return { clusters: resultClusters, orphanCards, computedAt: Date.now() }
}

parentPort!.postMessage(cluster(workerData.docs, workerData.minClusterSize))
