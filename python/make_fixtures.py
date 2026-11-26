"""Scores the example network with the package on this computer (NetworkX here, cograph through
Rscript) and writes fixtures/example_expected.json. The website must reproduce these numbers.
Run: python python/make_fixtures.py   (needs HUBLENS_RSCRIPT or Rscript on the PATH)"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "python"))

import networkx as nx  # noqa: E402

from hublens import core  # noqa: E402

pairs = []
for line in (ROOT / "public/example/string_interactions.tsv").read_text(encoding="utf-8").splitlines()[1:]:
    cols = line.split("\t")
    if len(cols) >= 2:
        pairs.append((cols[0], cols[1]))

G = core.build_graph(pairs)
nodes = list(G.nodes)
index = {v: i for i, v in enumerate(nodes)}
edges = [sorted((index[a], index[b])) for a, b in G.graph["edge_order"]]   # file order
NX = [m["id"] for m in core.METHOD_INFO if m["engine"] != "cograph"]
CG = [m for m in core.METHOD_INFO if m["engine"] == "cograph"]

scored = json.loads(core.score_json(len(nodes), json.dumps(edges), json.dumps(NX)))
text = core.cograph_text(G, [m["measure"] for m in CG])       # kept so the website's reader can be tested on it
from_r = json.loads(core.cograph_text_json(len(nodes), text, json.dumps([m["id"] for m in CG])))
scored["values"].update(from_r["values"])
scored["ranks"].update(from_r["ranks"])
cons = json.loads(core.consensus_json(json.dumps({m: scored["ranks"][m] for m in core.METHODS}), 10))

out = {"networkx": nx.__version__, "cograph": from_r["cograph"], "cograph_text": text, "nodes": nodes, "edges": edges,
       "methods": core.METHODS, "values": scored["values"], "ranks": scored["ranks"], "consensus": cons}
(ROOT / "fixtures/example_expected.json").write_text(json.dumps(out), encoding="utf-8")
print(f"{len(nodes)} genes, {len(edges)} interactions, networkx {nx.__version__}, cograph {from_r['cograph']}")
print("consensus top 10 (all methods):", [nodes[i] for i in cons["order"][:10]])
