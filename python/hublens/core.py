"""HubLens core: hub gene scores from an interaction network.

Most scores are one call to an existing package (listed in methods.json): NetworkX (Python)
where NetworkX has the method, cograph (R) for several it does not have. Four scores
(EcCentricity, BottleNeck, EPC, DMNC) are written in this file from their published definitions. This module builds the graph, calls them, ranks the genes and
counts the consensus. The website runs this same file in the browser (Pyodide) and the same
cograph_scores.R (webR), so the package and the website use one source.
"""
from __future__ import annotations

import json
import os
import shlex
import shutil
import subprocess
import tempfile
from pathlib import Path

import networkx as nx

HERE = Path(__file__).parent
METHOD_INFO = json.loads((HERE / "methods.json").read_text(encoding="utf-8"))
METHODS = [m["id"] for m in METHOD_INFO]
_INFO = {m["id"]: m for m in METHOD_INFO}

def _eccentricity(G):
    """EcCentricity (Hage and Harary 1995; as defined in Chin et al. 2014): the share of all genes that are in the gene's connected
    part, divided by the gene's eccentricity inside that part (networkx.eccentricity)."""
    n, out = G.number_of_nodes(), {}
    for part in nx.connected_components(G):
        for v, ecc in nx.eccentricity(G.subgraph(part)).items():
            out[v] = (len(part) / n) / ecc if ecc else 0.0
    return {v: out[v] for v in G}


def _edge_order(G):
    """Interactions in the order held by the graph (canonical unless build_graph was told to keep
    the given order), as index pairs into list(G)."""
    index = {v: i for i, v in enumerate(G)}
    pairs = G.graph.get("edge_order") or list(G.edges)
    return [(index[a], index[b]) for a, b in pairs]


def _bottleneck(G):
    """BottleNeck (Przulj et al. 2004; as defined in Chin et al. 2014).
    From every gene a breadth-first search tree is grown; a gene's partners are visited in the
    order of the interactions, and a gene hangs under the first gene that reached it.
    A gene scores one point for every tree in which more than a quarter of the genes of that
    connected part sit below it. The starting gene of a tree counts too.
    Where two shortest paths tie, the order of the interactions decides which tree is grown.
    Here that order is canonical (sorted), so the score depends on the network alone."""
    n = G.number_of_nodes()
    adj = [[] for _ in range(n)]
    for a, b in _edge_order(G):
        adj[a].append(b)
        adj[b].append(a)
    score = [0] * n
    for root in range(n):
        parent, order = {root: -1}, [root]
        for v in order:                               # the list grows while it is walked: a queue
            for w in adj[v]:
                if w not in parent:
                    parent[w] = v
                    order.append(w)
        below = dict.fromkeys(order, 0)
        for v in reversed(order):
            if parent[v] >= 0:
                below[parent[v]] += below[v] + 1
        limit = len(order) / 4.0
        for v in order:
            if below[v] > limit:
                score[v] += 1
    return dict(zip(G, map(float, score)))


def _dmnc(G):
    """DMNC (Lin et al. 2008; Chin et al. 2014): interactions / genes^1.7 inside the largest
    connected group formed by the gene's partners. When several groups are equally large, the one
    met first is kept, going through the partners in the order of the interactions (never the
    sum). The groups can hold different numbers of interactions, so in that rare case the order
    decides; here that order is canonical (sorted)."""
    genes = list(G)
    adj = [[] for _ in genes]
    for a, b in _edge_order(G):
        adj[a].append(b)
        adj[b].append(a)
    out = {}
    for i, v in enumerate(genes):
        partners, seen, best = G.subgraph(G[v]), set(), (0, 0)
        for j in adj[i]:
            p = genes[j]
            if p in seen:
                continue
            group = nx.node_connected_component(partners, p)
            seen |= group
            if len(group) > best[0]:
                best = (len(group), partners.subgraph(group).number_of_edges())
        out[v] = best[1] / best[0] ** 1.7 if best[0] else 0.0
    return out


#: fixed seed for EPC, so the same network always gives the same score
EPC_SEED = 20140101


def _epc(G, seed=EPC_SEED):
    """EPC, edge percolated component (Chin et al. 2003, 2014). The procedure is random; the seed
    is fixed here, so the same network always gives the same score.
    1. For each removal chance t = 0.50, 0.51, ... below 1: remove every interaction with chance t,
       30 times, and note the size of the largest connected group. Keep the t where that size
       varies most (0.97 if it never varies).
    2. With that t, 1000 times: remove interactions the same way; each gene gets the size of the
       group it is left in. The score is the average of those sizes."""
    return epc_run(G, seed)[0]


def epc_run(G, seed):
    """The EPC procedure for one seed. Returns ({gene: score}, the removal chance that was chosen)."""
    import numpy as np

    n = G.number_of_nodes()
    edges = _edge_order(G)
    ea, eb = (np.array(x, dtype=np.int64) for x in zip(*edges)) if edges else (np.zeros(0, np.int64), np.zeros(0, np.int64))
    rng = np.random.default_rng(seed)

    def group_sizes(t):
        """One removal round; returns for every gene the size of the group it is left in."""
        keep = rng.random(len(ea)) > t
        root = list(range(n))
        for a, b in zip(ea[keep].tolist(), eb[keep].tolist()):
            while root[a] != a:
                root[a] = root[root[a]]
                a = root[a]
            while root[b] != b:
                root[b] = root[root[b]]
                b = root[b]
            if a != b:
                root[b] = a
        top = []
        for v in range(n):
            r = v
            while root[r] != r:
                r = root[r]
            root[v] = r
            top.append(r)
        count = np.bincount(top, minlength=n)
        return count[top]

    threshold, most, t = 0.97, 0.0, 0.5
    while t < 1.0:
        largest = [float(group_sizes(t).max()) if n else 0.0 for _ in range(30)]
        mean = sum(largest) / 30.0
        spread = sum((x - mean) * (x - mean) for x in largest)
        if most < spread:
            most, threshold = spread, t
        t += 0.01
    total = np.zeros(n)
    for _ in range(1000):
        total += group_sizes(threshold)
    return dict(zip(G, (total / 1000.0).tolist())), threshold


_NETWORKX = {
    "Degree": lambda G: dict(G.degree()),
    "Betweenness": nx.betweenness_centrality,
    "Closeness": nx.closeness_centrality,
    "Harmonic": nx.harmonic_centrality,
    "Eigenvector": lambda G: nx.eigenvector_centrality(G, max_iter=1000),
    "PageRank": nx.pagerank,
    "Subgraph": nx.subgraph_centrality,
    "Laplacian": nx.laplacian_centrality,
    "Core": nx.core_number,
    "EcCentricity": _eccentricity,
    "BottleNeck": _bottleneck,
    "EPC": _epc,
    "DMNC": _dmnc,
}
#: engines that run in Python: "networkx" is a plain NetworkX call, "hublens" is written in this file from the published definitions
assert list(_NETWORKX) == [m["id"] for m in METHOD_INFO if m["engine"] != "cograph"], "methods.json and core.py disagree"

#: scores are compared at this many significant digits when ranking
RANK_DIGITS = 10
#: Subgraph centrality needs the eigenvalues of an n x n matrix; above this many genes it is left out
SUBGRAPH_LIMIT = 3000


def build_graph(pairs, keep_order=False):
    """Undirected simple graph from (gene, gene) pairs. Self-interactions are dropped,
    repeated pairs count once. Genes and interactions are put in a canonical (sorted) order,
    so the row order of the file cannot change any result; keep_order=True keeps the given order
    instead (used only to reproduce the order another program holds the interactions in)."""
    pairs = [(a, b) for a, b in pairs if a != b]
    if not keep_order:
        # Canonical order: genes A to Z, each interaction written with its earlier gene first,
        # interactions sorted. The same network then gives the same result however the rows of
        # the file are arranged (BottleNeck, DMNC and EPC would otherwise depend on that).
        pairs = sorted({(a, b) if a < b else (b, a) for a, b in pairs})
    G = nx.Graph()
    if not keep_order:
        G.add_nodes_from(sorted({g for pair in pairs for g in pair}))
    order = []
    for a, b in pairs:
        if not G.has_edge(a, b):
            G.add_edge(a, b)
            order.append((a, b))
    G.graph["edge_order"] = order
    return G


def rscript_command():
    """How to start Rscript: the HUBLENS_RSCRIPT setting (a command line), else Rscript on the PATH."""
    custom = os.environ.get("HUBLENS_RSCRIPT")
    if custom:
        return shlex.split(custom, posix=os.name != "nt")
    found = shutil.which("Rscript")
    return [found] if found else None


def parse_cograph_text(text, genes):
    """Reads what cograph_scores.R prints. Returns (cograph version, {measure: {gene: score} | None})."""
    version, out = None, {}
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("cograph "):
            version = line.split()[1]
        elif ";" in line:
            m, body = line.split(";", 1)
            out[m] = None if body == "NA" else dict(zip(genes, (float(x) for x in body.split(","))))
    return version, out


def cograph_text(G, measures):
    """Runs cograph_scores.R with Rscript and returns its text output."""
    cmd = rscript_command()
    if cmd is None:
        raise RuntimeError("These methods need R with the cograph package: install R, then install.packages('cograph').")
    index = {v: i + 1 for i, v in enumerate(G.nodes)}
    with tempfile.TemporaryDirectory() as tmp:
        edge_file = Path(tmp) / "edges.txt"
        edge_file.write_text("\n".join(f"{index[a]} {index[b]}" for a, b in G.edges) + "\n")
        run = subprocess.run(cmd + [str(HERE / "cograph_scores.R"), str(edge_file), str(len(index)), ",".join(measures)],
                             capture_output=True, text=True)
    if run.returncode != 0:
        raise RuntimeError("cograph failed: " + run.stderr.strip()[-500:])
    return "\n".join(line.strip() for line in run.stdout.splitlines() if line.startswith("cograph ") or ";" in line)


def score(G, methods=None):
    """{method: {gene: score}} for the methods asked for (all when None).
    A method that cannot be computed for this network maps to None."""
    methods = list(methods or METHODS)
    for m in methods:
        if m not in _INFO:
            raise ValueError(f"unknown method: {m}")
    r_methods = [m for m in methods if _INFO[m]["engine"] == "cograph"]
    from_r = parse_cograph_text(cograph_text(G, [_INFO[m]["measure"] for m in r_methods]), list(G.nodes))[1] if r_methods else {}
    out = {}
    for m in methods:
        if _INFO[m]["engine"] == "cograph":
            out[m] = from_r.get(_INFO[m]["measure"])
        elif m == "Subgraph" and G.number_of_nodes() > SUBGRAPH_LIMIT:
            out[m] = None
        else:
            try:
                out[m] = {v: float(x) for v, x in _NETWORKX[m](G).items()}
            except nx.PowerIterationFailedConvergence:
                out[m] = None
    return out


def rank(scores):
    """Competition ranks (1, 2, 2, 4): the highest score is rank 1, equal scores share a rank.
    Whole-number scores (Degree, MCC, MNC, Stress, ...) are compared exactly; other scores at
    RANK_DIGITS significant digits, so that rounding noise does not split genes that are equal."""
    if all(x == int(x) for x in scores.values()):
        key = dict(scores)
    else:
        key = {v: float(f"{x:.{RANK_DIGITS - 1}e}") for v, x in scores.items()}
    order = sorted(key, key=lambda v: -key[v])          # stable: ties keep the gene order
    ranks, last, last_rank = {}, None, 0
    for pos, v in enumerate(order, start=1):
        if key[v] != last:
            last, last_rank = key[v], pos
        ranks[v] = last_rank
    return {v: ranks[v] for v in scores}


def consensus(ranks, top=10):
    """ranks: {method: {gene: rank}}. Returns the genes ordered by votes (how many methods place
    the gene in their top `top`), then by mean rank, then by gene order; with votes and mean rank.
    "common" lists, in that same order, the genes that are in the top `top` of every method
    (a gene tied at the cut-off counts as in the top)."""
    methods = [m for m in ranks if ranks[m] is not None]
    if not methods:
        return {"order": [], "votes": {}, "mean_rank": {}, "common": []}
    genes = list(ranks[methods[0]])
    votes = {v: sum(ranks[m][v] <= top for m in methods) for v in genes}
    mean = {v: sum(ranks[m][v] for m in methods) / len(methods) for v in genes}
    key = {v: float(f"{mean[v]:.{RANK_DIGITS - 1}e}") for v in genes}
    index = {v: i for i, v in enumerate(genes)}
    order = sorted(genes, key=lambda v: (-votes[v], key[v], index[v]))
    common = [v for v in order if votes[v] == len(methods)]
    return {"order": order, "votes": votes, "mean_rank": mean, "common": common}


# ---------- entry points used by the website (JSON in, JSON out) ----------

def _columns(scores, n):
    values, ranks = {}, {}
    for m, s in scores.items():
        r = None if s is None else rank(s)
        values[m] = None if s is None else [s[v] for v in range(n)]
        ranks[m] = None if r is None else [r[v] for v in range(n)]
    return {"values": values, "ranks": ranks}


def score_json(n, edges_json, methods_json):
    """NetworkX methods. Genes are numbered 0..n-1.
    Returns {"values": {method: [..]|null}, "ranks": {method: [..]|null}}."""
    G = nx.Graph()
    G.add_nodes_from(range(n))
    order = []
    for a, b in json.loads(edges_json):
        if a != b and not G.has_edge(a, b):
            G.add_edge(a, b)
            order.append((a, b))
    G.graph["edge_order"] = order
    return json.dumps(_columns(score(G, json.loads(methods_json)), n))


def cograph_text_json(n, text, methods_json):
    """cograph methods on the website: `text` is what cograph_scores.R returned in the browser.
    Same return shape as score_json, plus the cograph version."""
    version, by_measure = parse_cograph_text(text, range(n))
    out = _columns({m: by_measure.get(_INFO[m]["measure"]) for m in json.loads(methods_json)}, n)
    out["cograph"] = version
    return json.dumps(out)


def consensus_json(ranks_json, top):
    ranks = {m: (None if r is None else dict(enumerate(r))) for m, r in json.loads(ranks_json).items()}
    c = consensus(ranks, int(top))
    n = len(c["order"])
    return json.dumps({"order": c["order"], "votes": [c["votes"][v] for v in range(n)], "mean_rank": [c["mean_rank"][v] for v in range(n)], "common": c["common"]})
