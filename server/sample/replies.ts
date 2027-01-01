/**
 * Hand-written content for the sample project, used only when no AI key is set.
 * It has the same shape as AI output and passes through the same checks.
 */
import { all } from "../db.ts";
import type { Scored } from "../mastery.ts";
import { BFS_CODE, BUG_FIXED, TRACE_CODE } from "./code.ts";

export type SampleTask = "map" | "quick" | "exam" | "grade" | "plan" | "lecture" | "chat" | "practice" | "explainGrade" | "recall" | "offline";
type Ctx = Record<string, any>;

/** Each step in is one level deeper. The number is how much the topic matters. */
const OUTLINE = `
Graph basics | 3 | What graphs are made of and how to store them.
  Vertices and edges | 3 | The parts of a graph and the words for them.
    Edge direction | 3 | Whether an edge can be crossed one way or both ways.
      Undirected edges | 3 | The edge works both ways, like a friendship.
      Directed edges | 3 | The edge goes one way, like following someone.
    Degree | 3 | How many edges touch a vertex.
      In-degree | 2 | How many edges arrive at a vertex.
      Out-degree | 2 | How many edges leave a vertex.
  Storing a graph | 4 | Two ways to keep a graph in memory, and what each one costs.
    Adjacency lists | 4 | Each vertex keeps a list of its neighbors.
      List space | 3 | It takes V plus E space, which suits sparse graphs.
      Neighbor scans | 3 | Visiting every neighbor takes time equal to the degree.
    Adjacency matrices | 3 | A V by V table says whether each edge exists.
      Instant edge checks | 3 | Looking up one edge takes constant time.
      Matrix space | 3 | It always costs V squared, even with few edges.
Breadth-first search | 4 | Exploring a graph ring by ring with a queue.
  Queue order | 4 | Why the search uses first in, first out.
    First in, first out | 4 | The vertex that has waited longest leaves next.
      Rings by distance | 4 | Everything at distance k leaves before anything at k + 1.
      Stack mix-up | 3 | Taking the newest item instead turns it into a deep search.
    Marking as seen | 4 | When to record that a vertex has been found.
      Mark on entry | 4 | Mark a vertex when it joins the queue, not when it leaves.
      Double queueing | 3 | Marking late lets the same vertex join twice.
  Fewest edges | 4 | Why the first arrival is along a path with the fewest edges.
    Distance counting | 3 | A neighbor is one step further than the vertex that found it.
    Equal edges only | 3 | The promise fails once edges have different costs.
Depth-first search | 4 | Following one path to its end before backing up.
  Call stack | 3 | How recursion remembers the way back.
    Recursive version | 3 | Each call waits while the next one goes deeper.
      Backing up | 3 | A finished call returns to the vertex that made it.
      Stack overflow | 3 | A path of V vertices can go V calls deep.
    Explicit stack | 2 | A list you manage yourself avoids the call limit.
  Cycle detection | 4 | Spotting a loop in a directed graph.
    Vertex states | 3 | Track whether each vertex is new, in progress or finished.
      Still in progress | 3 | Its call has not returned yet.
      Finished | 2 | Everything past it has been explored.
    Back edges | 4 | An edge into a vertex in progress closes a loop.
Shortest paths | 5 | Finding the cheapest route when edges have weights.
  Dijkstra's algorithm | 5 | Always finishing the closest open vertex.
    Choosing the next vertex | 4 | Take the open vertex with the smallest known distance.
      Final distances | 4 | Once a vertex is finished, its number never changes.
      Heap running time | 3 | A binary heap gives V plus E, times log V.
    Relaxing edges | 5 | Checking whether a route through this vertex is cheaper.
      Starting at infinity | 2 | Unknown distances begin as the worst possible guess.
      Updating a distance | 4 | Keep the smaller of the old and new totals.
  Negative weights | 3 | What goes wrong when an edge has a cost below zero.
    Broken promise | 3 | A longer path can turn out to be cheaper.
    Bellman-Ford | 3 | Relaxes every edge again and again instead.
      Rounds needed | 2 | V minus 1 rounds are enough without a negative cycle.
      Negative cycles | 2 | If a further round still helps, there is one.
Order and trees | 3 | Two classic jobs built on the same ideas.
  Topological sort | 3 | Lining up a directed graph so every edge points forward.
    When an order exists | 3 | Exactly when the graph has no cycle.
    Kahn's algorithm | 3 | Repeatedly removes a vertex nothing points to.
      In-degree zero | 3 | Such a vertex has nothing left that must come first.
      Leftover vertices | 2 | If some are never removed, they sit on a cycle.
  Spanning trees | 3 | Connecting everything for the least total weight.
    Tree size | 2 | A spanning tree always has V minus 1 edges.
    Kruskal's algorithm | 3 | Goes through the edges from lightest to heaviest.
      Skipping cycles | 3 | Ignore an edge whose ends are already joined.
      Union-find | 2 | Tracks which group each vertex belongs to.
`;
export const SAMPLE_MAP = OUTLINE.trim().split("\n").map((line) => {
  const [name, weight, summary] = line.trim().split(" | ") as [string, string, string];
  return { level: line.search(/\S/) / 2 + 1, name, summary, weight: Number(weight) };
});

type Item = { flash: [string, string, string]; mcq: [string, string, string, string, string, string]; blank: [string, string[], string] };
const BANK: Record<string, Item> = {
  "Vertices and edges": {
    flash: ["Degree of a vertex", "The number of edges touching it.", "In a directed graph this splits into in-degree and out-degree."],
    mcq: ["You model Twitter follows as a graph. What kind fits best?", "Directed, because following someone does not mean they follow you", "Undirected, because both people are on the same site", "Weighted, because some accounts are more popular", "A tree, because accounts have followers", "A follow only goes one way, so the edge needs a direction."],
    blank: ["In an undirected graph, the number of edges touching a vertex is called its _____.", ["degree"], "Degree counts the edges at a vertex."],
  },
  "Adjacency lists": {
    flash: ["Space used by an adjacency list", "O(V + E)", "One slot per vertex, plus one entry per edge end."],
    mcq: ["A road map has a million crossings with about 3 roads each. Why use an adjacency list?", "Space grows with the roads that exist, not with every possible pair", "Checking if two crossings connect takes constant time", "It keeps the crossings sorted by distance", "It is the only structure BFS can use", "The graph is sparse, so a list stores about 6 million entries instead of a trillion cells."],
    blank: ["An adjacency list takes O(_____) space.", ["V + E", "E + V", "|V| + |E|", "n + m"], "Every vertex has a slot, and every edge shows up in a list."],
  },
  "Adjacency matrices": {
    flash: ["Time to check one edge in an adjacency matrix", "O(1)", "You read a single cell of the table."],
    mcq: ["When is an adjacency matrix the better choice?", "The graph is dense and you check single edges all the time", "The graph has many vertices and few edges", "You mostly loop over the neighbors of a vertex", "You need to save memory", "Dense graphs fill the table anyway, and one lookup answers an edge check."],
    blank: ["An adjacency matrix always takes O(_____) space.", ["V^2", "V squared", "V*V", "n^2", "V²"], "There is a cell for every pair of vertices, whether or not the edge exists."],
  },
  "Queue order": {
    flash: ["Data structure behind BFS", "A queue: first in, first out.", "It makes sure closer vertices are handled before farther ones."],
    mcq: ["When should BFS mark a vertex as seen?", "When it is added to the queue", "When it is taken off the queue", "After all its neighbors are done", "Only if it is the goal", "Waiting until it leaves lets other vertices add it a second time."],
    blank: ["BFS keeps the vertices it still has to visit in a _____.", ["queue", "fifo queue"], "First in, first out gives you ring by ring order."],
  },
  "Fewest edges": {
    flash: ["What BFS guarantees about the first path to a vertex", "It has the fewest edges of any path from the start.", "Everything at distance k is finished before distance k + 1 begins."],
    mcq: ["BFS finds a route from A to F. What do you know about it?", "No other route uses fewer edges", "No other route has a smaller total weight", "It is the only route", "It visits every vertex once", "BFS counts edges. It knows nothing about weights."],
    blank: ["BFS finishes all vertices at distance k before any at distance _____.", ["k + 1", "k plus 1"], "This ring by ring order is the reason BFS finds paths with the fewest edges."],
  },
  "Call stack": {
    flash: ["What recursive DFS uses to remember the way back", "The call stack.", "Each open call is a vertex on the current path."],
    mcq: ["Recursive DFS crashes on a graph shaped like one long chain. Why?", "Every vertex adds a call before any of them returns", "The queue runs out of memory", "The chain has a cycle", "DFS takes exponential time on chains", "The recursion gets V calls deep, which can overflow the stack."],
    blank: ["DFS run without recursion needs an explicit _____.", ["stack"], "It takes the place of the call stack."],
  },
  "Cycle detection": {
    flash: ["Back edge", "An edge into a vertex that is still on the current DFS path.", "In a directed graph, a back edge means there is a cycle."],
    mcq: ["During DFS on a directed graph you meet an edge to a vertex that is already finished. What does it mean?", "Nothing bad. It is not a cycle", "There is a cycle", "The graph is undirected", "DFS has a bug", "Only an edge into a vertex that is still open closes a loop."],
    blank: ["An edge to a vertex still on the DFS call stack is called a _____ edge.", ["back"], "It leads back up the current path, which closes a loop."],
  },
  "Dijkstra's algorithm": {
    flash: ["Relaxing an edge", "Checking if going through the current vertex gives its neighbor a shorter path.", "If it does, update the neighbor's distance."],
    mcq: ["Which vertex does Dijkstra finish next?", "The open vertex with the smallest known distance", "The neighbor with the lightest edge", "The vertex that was found first", "The vertex with the most edges", "With no negative edges, nothing can improve on the smallest open distance."],
    blank: ["To pick the closest open vertex quickly, Dijkstra uses a priority queue, often built as a binary _____.", ["heap", "min-heap", "min heap"], "It gives you the smallest distance in O(log V)."],
  },
  "Negative weights": {
    flash: ["Algorithm for shortest paths with negative edges", "Bellman-Ford", "It runs in O(V * E) and also finds negative cycles."],
    mcq: ["Why can Dijkstra give a wrong answer with a negative edge?", "A finished vertex may later turn out to have a cheaper path", "The heap cannot store negative numbers", "It would loop forever", "It skips any negative edge", "Dijkstra trusts that a longer path never costs less. A negative edge breaks that promise."],
    blank: ["The algorithm that handles negative edges by relaxing every edge again and again is Bellman-_____.", ["Ford"], "V - 1 rounds are enough when there is no negative cycle."],
  },
  "Topological sort": {
    flash: ["When a topological order exists", "Exactly when the directed graph has no cycle.", "In a cycle, each vertex would have to come before itself."],
    mcq: ["Which problem is a topological sort?", "Ordering classes so prerequisites come first", "Finding the cheapest flight", "Connecting houses with the least cable", "Checking if two people are friends", "Each prerequisite is an edge that has to point forward."],
    blank: ["Kahn's algorithm keeps removing vertices whose in-degree is _____.", ["0", "zero"], "Nothing has to come before them any more."],
  },
  "Spanning trees": {
    flash: ["Edges in a spanning tree of V vertices", "V - 1", "One fewer splits the graph, one more makes a cycle."],
    mcq: ["Kruskal looks at an edge whose ends are already in the same group. What does it do?", "Skips it, because it would close a cycle", "Keeps it, because it is light", "Removes the heaviest edge in the group", "Starts a new group", "The two ends are already connected, so the edge only adds weight."],
    blank: ["Kruskal tracks which vertices are connected with a structure called union-_____.", ["find"], "Find says which group a vertex is in, and union merges two groups."],
  },
};

const number = (topics: Scored[], name: string) => topics.findIndex((x) => x.name === name) + 1;
const blankQ = { code: null, options: null, answerIndex: null, accepted: null };
const card = (n: number, i: Item) => ({ ...blankQ, type: "flashcard", topic: n, prompt: i.flash[0], answer: i.flash[1], explanation: i.flash[2] });
const mcq = (n: number, i: Item) => ({ ...blankQ, type: "mcq", topic: n, prompt: i.mcq[0], options: i.mcq.slice(1, 5), answerIndex: 0, answer: i.mcq[1], explanation: i.mcq[5] });
const blank = (n: number, i: Item) => ({ ...blankQ, type: "blank", topic: n, prompt: i.blank[0], accepted: i.blank[1], answer: i.blank[1][0], explanation: i.blank[2] });

const known = (topics: Scored[]) => topics.filter((x) => BANK[x.name]);
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).map((w) => w.replace(/(ing|ed|es|s)$/, "")));
function coverage(given: string, want: string) {
  const g = words(given), w = [...words(want)];
  return w.length ? w.filter((x) => g.has(x)).length / w.length : 0;
}

const bfsEdges = ["ab", "bc", "cd", "ad", "ae"].map((e) => ({ from: e[0], to: e[1], weight: null }));
const roads = [["A", "B", 4], ["A", "C", 1], ["C", "B", 2], ["B", "D", 5], ["C", "D", 8], ["D", "E", 3]].map(([from, to, weight]) => ({ from, to, weight }));
const none = { values: null, target: null, edges: null, start: null, directed: null, a: null, b: null };
const bfsRun = { ...none, algorithm: "bfs", edges: bfsEdges, start: "a", directed: false };
const dijkstraRun = { ...none, algorithm: "dijkstra", edges: roads, start: "A", directed: false };

const wantsPaths = (focus: string[] = []) => ["Dijkstra's algorithm", "Negative weights"].includes(focus.find((f) => BANK[f]) ?? "");
const s = (say: string, visual: string | null = null, at: number | null = null) => ({ say, visual, at });

const BFS_LESSON = {
  title: "Rings in a pond: how breadth-first search works",
  starters: ["Why mark a node when it joins the queue?", "When would I pick DFS over BFS?", "Does BFS work with weighted edges?"],
  segments: [
    s("Say you want to know how many introductions stand between you and someone you've never met. Your friends are one step away. Their friends are two steps away. You'd check everyone at one step before bothering with anyone at two."),
    s("That's the entire idea of breadth-first search. The rest of this lesson is about how to make a computer do it without getting lost or repeating itself."),
    s("First, the thing we're searching. Look at node a in the middle. A circle like this is called a vertex, or a node. It could be a person, a web page or a street corner.", "v1", 0),
    s("The lines are edges. This one connects b and c, and it has no arrow, so you can cross it both ways. That makes the graph undirected.", "v1", 1),
    s("Now find node e in the corner. Only one edge touches it, so its degree is one. Degree just means how many edges a node has.", "v1", 2),
    s("One odd detail. There are two separate edges between a and d. That's allowed in some graphs. For searching it changes nothing, because one way across is as good as two.", "v1", 3),
    s("Here's the same graph, laid out in a circle, with that extra edge dropped. We start at a. We mark it as seen and put it in a queue. A queue works like a line at a coffee shop: whoever joined first gets served first.", "v2", 0),
    s("Take a from the front of the line. It has three neighbors, b, d and e, and we've never seen any of them. So all three join the back, and each one gets a distance of one.", "v2", 1),
    s("Next in line is b. Its neighbors are a and c. We've already seen a, so we skip it. But c is new, so it joins the line with distance two.", "v2", 2),
    s("Then comes d. It touches a and c, and both are already seen. Nothing to add. Notice that c was reachable from d as well, but b got there first.", "v2", 3),
    s("Node e only knows a, so it adds nothing. And last we take c, which has no new neighbors either.", "v2", 5),
    s("The line is empty, so we're done. Look at the small numbers. Everything at distance one was handled before the one node at distance two. That order is why each number is the fewest edges you need.", "v2", 6),
    s("Now let's see the same search as code. This really ran, so the values on screen are the true ones. We start with a dictionary called dist that says a is zero steps away from itself.", "v3", 10),
    s("Then we make the queue, with only a inside.", "v3", 11),
    s("The loop takes a off the front. Then it looks at the first neighbor, b, and asks if b is already in dist. It isn't.", "v3", 14),
    s("So b gets its distance, which is one more than the distance of a. Watch the order here. We write the distance before b goes into the queue. That's how we mark it as seen.", "v3", 16),
    s("Why does that matter? Skip ahead to when b is being handled and it finds c. Now c has a distance of two, and it's in the line.", "v3", 34),
    s("Later, d looks at c too. But c is already in dist, so the check fails and nothing happens. If we had waited to mark c until it left the queue, it would be in there twice.", "v3", 40),
    s("Every node enters the queue once, and every edge gets looked at a fixed number of times. So the total work grows with nodes plus edges. People write that as O of V plus E."),
    s("Here's where it breaks. BFS counts edges, and it treats them all the same. If one road takes a minute and another takes an hour, the path with the fewest roads might be the slowest. For that you need Dijkstra's algorithm, which is a story for another round."),
  ],
};
const BFS_AUDIO = {
  title: "Rings in a pond: how breadth-first search works", starters: BFS_LESSON.starters,
  segments: [
    s("Say you want to know how many introductions stand between you and someone you've never met. Your friends are one step away. Their friends are two steps away. You'd check everyone at one step before bothering with anyone at two."),
    s("That's the entire idea of breadth-first search. The world we search is called a graph. It has points, called vertices, and links between them, called edges."),
    s("Picture five friends. Ann knows Bo, Dee and Eli. Bo also knows Cy, and Cy knows Dee. That's all of them. We start at Ann and want the distance to everyone else."),
    s("We need one tool, a queue. It works like a line at a coffee shop. Whoever joins first gets served first."),
    s("Put Ann in the line with distance zero. Now serve Ann. She knows Bo, Dee and Eli, and they're all new. Each gets distance one, and they join the line in that order."),
    s("Next we serve Bo. He knows Ann, but we've already met her. He also knows Cy, who is new. So Cy gets distance two and joins the back, behind Dee and Eli."),
    s("Then Dee. She knows Ann and Cy, and we've met them both. Then Eli, who only knows Ann. Then Cy, who has nobody new. The line is empty and we're finished."),
    s("The order was Ann, then Bo, Dee and Eli, then Cy. Distance zero, then all of the ones, then the two. A line can't serve someone at distance two while someone at distance one is still waiting in front of them."),
    s("That gives us a promise. The first time breadth-first search reaches a point, it got there with the fewest edges possible."),
    s("There's one classic mistake. You have to mark people as met when they join the line, not when they're served. Otherwise Bo and Dee would both add Cy, and Cy would be waiting in line twice."),
    s("What does it cost? Each point joins the line once, and each link gets checked a fixed number of times. So the work grows with points plus links. Written out, that's O of V plus E."),
    s("And here's where it breaks. This search counts links and treats them all as equal. If one link takes a minute and another takes an hour, fewest links and fastest route are different questions. That's when you reach for Dijkstra's algorithm."),
  ],
};
const PATHS_LESSON = {
  title: "Always finish the closest one: Dijkstra's algorithm",
  starters: ["What does relaxing an edge mean?", "Why do negative edges break Dijkstra?", "How is this different from BFS?"],
  segments: [
    s("Your map app offers two routes. One has two long roads, the other has four short ones. Counting roads won't help you here. You need to add up the minutes."),
    s("So every edge gets a weight, which is its cost. The question becomes: what is the cheapest total from the start to every other place?"),
    s("Here's a small map. We begin at A. It's zero away from itself. For everything else we know nothing yet, so we write infinity. Think of it as a guess that can only get better.", "v1", 0),
    s("The closest place we know is A itself, at zero. So we finish A. Finishing means its number will never change again.", "v1", 1),
    s("Now look past A. The road to B costs four, and the road to C costs one. Both beat infinity, so we write them down. This is called relaxing an edge.", "v1", 2),
    s("Which one do we finish next? The closest open place, which is C at one. Could some sneaky route reach C for less? It would have to leave A by the other road, and that already costs four.", "v1", 3),
    s("Look past C. Going to B through C costs one plus two, which is three. That beats four, so B improves. And D gets its first real number, nine.", "v1", 4),
    s("B is the closest open place now, at three. Finish it.", "v1", 5),
    s("From B, the road to D costs five, for a total of eight. That's better than nine. So the best way to D has three roads, and the two road route lost.", "v1", 6),
    s("Then D is finished at eight, and through it we reach E for eleven.", "v1", 8),
    s("And that's all of them. The bright edges are the cheapest route to each place.", "v1", 10),
    s("The whole thing rests on one promise: making a path longer never makes it cheaper. That's why the closest open place is safe to finish."),
    s("A negative edge breaks the promise. You could finish a place, then find a detour that hands you a refund and gets there for less. Dijkstra never goes back to check. If you have negative edges, use Bellman-Ford. It's slower, but it keeps checking."),
  ],
};
const PATHS_AUDIO = {
  title: PATHS_LESSON.title, starters: PATHS_LESSON.starters,
  segments: [
    ...PATHS_LESSON.segments.slice(0, 2),
    s("Keep a tiny map in your head with just three towns: Ash, Birch and Cedar. The road from Ash to Birch costs four. Ash to Cedar costs one. And Cedar to Birch costs two."),
    s("We start in Ash, so Ash costs zero. For the others we know nothing yet, so call them infinity. Think of it as a guess that can only get better."),
    s("From Ash we can see two roads. Birch would cost four, and Cedar would cost one. We write both down. Updating a guess like this is called relaxing an edge."),
    s("Now, which town can we be sure about? Cedar, at one. Any other way to Cedar would have to go through Birch first, and that already costs four. So Cedar is finished."),
    s("From Cedar, the road to Birch costs two more. One plus two is three, and that beats our old guess of four. So Birch drops to three, and then we finish Birch."),
    s("That's Dijkstra's algorithm. Finish the closest open town, relax its roads, and repeat. The best route to Birch used two roads, even though a direct one existed."),
    ...PATHS_LESSON.segments.slice(-2),
  ],
};

const PRACTICE: Record<string, (topics: Scored[]) => object> = {
  trace: (ts) => ({ kind: "trace", reason: "You just saw this search run. Predicting it yourself is what makes it stick.", topic: number(ts, "Queue order"), trace: { title: "Breadth-first search from a", algorithm: { ...bfsRun, edges: ["ab", "ac", "bd", "ce", "de", "cf"].map((e) => ({ from: e[0], to: e[1], weight: null })) }, code: null } }),
  bug: (ts) => ({ kind: "bug", reason: "One wrong word turns this search into a different one. Spotting it proves you know the difference.", topic: number(ts, "Queue order"), bug: { task: "This should visit nodes in breadth-first order. It runs without errors, but the order is wrong. Which line is to blame?", fixedCode: BUG_FIXED, line: "node = queue.popleft()", broken: [{ line: "node = queue.pop()", explanation: "pop() takes the newest item, so the queue acts like a stack and the search goes deep first. popleft() takes the oldest item, which is what makes it breadth-first." }] } }),
  blanks: (ts) => ({ kind: "blanks", reason: "These two sentences come up in almost every exam on graphs, so it pays to know them cold.", topic: number(ts, "Fewest edges"), blanks: { title: "Why BFS finds the fewest edges", isCode: false, text: "Breadth-first search uses a queue, so vertices leave in the order they arrived. Every vertex at distance k is finished before any vertex at distance k + 1. A vertex is marked as seen when it enters the queue. This means the first path to reach it has the fewest edges.", keyTerms: ["queue", "order", "distance", "seen", "enters", "first", "fewest"] } }),
  explain: (ts) => ({ kind: "explain", reason: "If you can teach it, you know it.", topic: number(ts, "Negative weights"), explain: { prompt: "A friend says Dijkstra's algorithm works on any weighted graph. Explain why that's wrong, and what they should use instead.", hints: ["What does it mean for a vertex to be finished?", "What could a negative edge do after that?"], rubric: ["Dijkstra makes the smallest open distance final and never revisits that vertex", "This assumes a longer path never costs less", "A negative edge can make a later path cheaper than the finished distance", "Bellman-Ford handles negative edges by relaxing every edge repeatedly"] } }),
};
const CODE_TRACE = (ts: Scored[]) => ({ kind: "trace", reason: "Recursion is easier to trust once you've followed it by hand.", topic: number(ts, "Call stack"), trace: { title: "Counting paths with recursion", algorithm: null, code: TRACE_CODE } });
const noKinds = { explain: null, blanks: null, bug: null, trace: null };

export const sampleReplies: Record<SampleTask, (c: Ctx) => unknown> = {
  map: () => ({ topics: SAMPLE_MAP }),
  quick: ({ topics, focus, cycle }) => {
    const order = known(topics).sort((a, b) => Number(focus.includes(b.name)) - Number(focus.includes(a.name)));
    const avg = order.reduce((n, x) => n + x.mastery, 0) / order.length;
    const format = avg < 25 && cycle === 1 ? "flashcards" : avg < 65 ? "mcq" : "blanks";
    const make = { flashcards: card, mcq, blanks: blank }[format as "mcq"];
    const reason = { flashcards: "These notes are full of new terms, so flashcards show fastest which ones you already own.", mcq: "You know the vocabulary. These check if you can tell the close ideas apart.", blanks: "You're getting strong, so this time there are no options to lean on." }[format];
    return { format, reason, questions: order.slice(0, 8).map((x) => make(number(topics, x.name), BANK[x.name]!)) };
  },
  exam: ({ topics }) => {
    const ts = known(topics);
    const shortQ = (name: string, prompt: string, answer: string) => ({ ...blankQ, type: "short", topic: number(topics, name), prompt, answer, explanation: answer });
    return { minutes: 25, questions: [
      ...ts.map((x) => mcq(number(topics, x.name), BANK[x.name]!)),
      ...ts.filter((_, i) => i % 2 === 0).map((x) => blank(number(topics, x.name), BANK[x.name]!)),
      shortQ("Cycle detection", "How does depth-first search find a cycle in a directed graph?", "It finds a cycle when it meets an edge to a vertex that is still on the current call stack. That is called a back edge. Finished vertices do not count."),
      shortQ("Adjacency matrices", "When would you choose an adjacency matrix over an adjacency list, and what does it cost you?", "Choose a matrix for a dense graph or when you often check single edges, because a check takes constant time. The cost is space, always V squared, even with few edges."),
    ] };
  },
  grade: ({ items }) => ({ grades: items.map((x: { answer: string; given: string }, i: number) => ({ number: i + 1, score: Math.min(1, Math.round(coverage(x.given, x.answer) * 1.6 * 4) / 4), feedback: `The sample tutor can only match key words, so treat this score as rough. A full answer: ${x.answer}` })) }),
  plan: ({ focus }) => ({ visuals: wantsPaths(focus)
    ? [{ kind: "algorithm", title: "Dijkstra from A", algorithm: dijkstraRun, code: null, query: null, purpose: "Watch distances improve" }]
    : [
      { kind: "diagram", title: "The parts of a graph", algorithm: null, code: null, query: "undirected graph", purpose: "Name the parts" },
      { kind: "algorithm", title: "Breadth-first search from a", algorithm: bfsRun, code: null, query: null, purpose: "Watch the queue" },
      { kind: "code", title: "Breadth-first search in Python", algorithm: null, code: BFS_CODE, query: null, purpose: "See it run" },
    ] }),
  lecture: ({ focus, visuals, visualsOn }) => {
    const full = wantsPaths(focus) ? PATHS_LESSON : BFS_LESSON;
    const needed = new Set(full.segments.map((x) => x.visual).filter(Boolean));
    return visualsOn && [...needed].every((v) => visuals.includes(v)) ? full : wantsPaths(focus) ? PATHS_AUDIO : BFS_AUDIO;
  },
  chat: async ({ text, projectId }) => {
    const q = (String(text).toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !/^(the|and|why|how|what|when|does|with|for|you|can|are|this|that|would|pick|over|explain|different|way|use|not|mean|work)$/.test(w));
    const hit = q.length ? (await all<{ body: string }>("SELECT body FROM chunks WHERE chunks MATCH ? AND project_id=? ORDER BY rank LIMIT 1", q.map((w) => `"${w}"`).join(" OR "), projectId))[0] : undefined;
    if (!hit) return { reply: "I couldn't find that in the sample notes. This is the sample tutor, which can only look things up. Connect a free AI key and I can answer in my own words.", confusion: null };
    const paras = hit.body.split("\n\n").map((x) => ({ x, n: q.filter((w) => x.toLowerCase().includes(w)).length })).sort((a, b) => b.n - a.n);
    return { reply: `Here's what the sample notes say:\n\n${paras[0]!.x}\n\n(This is the sample tutor. It looks things up, but it can't reason about your question until you connect a free AI key.)`, confusion: null };
  },
  practice: ({ kind, topics, nth }) => {
    const pick = kind ?? ["trace", "bug", "blanks", "explain"][nth % 4 ? (nth - 1) % 4 : 3];
    const body = pick === "trace" && nth % 2 === 0 ? CODE_TRACE(topics) : PRACTICE[pick]!(topics);
    return { ...noKinds, ...body };
  },
  explainGrade: ({ text, rubric }) => {
    const marks = (rubric as string[]).map((r) => ({ r, ok: coverage(text, r) >= 0.34 }));
    const score = marks.filter((m) => m.ok).length / marks.length;
    return { score, summary: "The sample tutor checks for key ideas by matching words, so treat this as a rough guide.", good: marks.filter((m) => m.ok).map((m) => m.r), fix: marks.filter((m) => !m.ok).map((m) => m.r), answer: "Dijkstra finishes the closest open vertex and never looks at it again. That's only safe if a longer path can't cost less. With a negative edge, a path found later can beat a distance that was already final, so the answer comes out wrong. Bellman-Ford fixes this by relaxing every edge over and over, up to V minus 1 times.", misconception: null };
  },
  recall: ({ given, text }) => {
    const score = coverage(given, text);
    return { score, summary: "", good: score > 0.6 ? ["Most of the key words made it in."] : [], fix: score < 0.9 ? ["Compare your version with the original and look for the parts you skipped."] : [], answer: text, misconception: null };
  },
  offline: ({ text, right, wrong, score, topics }) => {
    const ts = known(topics), names = (x: string) => ts.filter((n) => coverage(x, n.name) >= 0.5);
    const bad = names(wrong), good = names(right).filter((x) => !bad.includes(x)), seen = names(text).filter((x) => !bad.includes(x) && !good.includes(x));
    const base = score === null ? 0.5 : score / 100;
    const hits = [...good.map((x) => [x, 1] as const), ...bad.map((x) => [x, 0] as const), ...seen.map((x) => [x, base] as const)];
    const use = hits.length ? hits : score !== null ? ts.map((x) => [x, base] as const) : [];
    return { percent: score, summary: use.length ? `I updated your map from what you told me. The sample tutor only spots topic names, so files aren't read.` : "I couldn't match that to a topic. Try naming topics like Queue order or Topological sort, or add a score.", results: use.map(([x, v]) => ({ topic: number(topics, x.name), score: v, note: "" })), misconceptions: [] };
  },
};
