export const SAMPLE_NAME = "Graphs and Search";
export const SAMPLE_TITLE = "Course notes: graphs and search";
export const SAMPLE_SOURCE = `Graph basics
A graph is a set of vertices joined by edges. In an undirected graph an edge works both ways. In a directed graph it only goes from one vertex to another. The degree of a vertex is the number of edges touching it. V is the number of vertices and E is the number of edges.

Adjacency lists
An adjacency list stores, for each vertex, the list of its neighbors. It takes O(V + E) space, which is small when the graph is sparse. Visiting all neighbors of a vertex takes time equal to its degree. Checking for one specific edge means scanning a list.

Adjacency matrices
An adjacency matrix is a V by V table where cell (u, v) says whether that edge exists. Checking one edge takes O(1). The table always takes O(V^2) space, so it suits dense graphs.

Breadth-first search
Breadth-first search (BFS) explores a graph in rings around the start. It uses a queue, which is first in, first out. Vertices are marked as seen when they enter the queue, not when they leave it. Otherwise the same vertex could be queued twice. BFS runs in O(V + E) time with an adjacency list.

Fewest edges
Because BFS finishes everything at distance k before it touches distance k + 1, the first time it reaches a vertex is along a path with the fewest edges. This only holds when every edge counts the same.

Depth-first search
Depth-first search (DFS) follows one path as far as it can, then backs up. It uses a stack. The recursive version uses the call stack. DFS also runs in O(V + E). On a very long path the recursion can get V calls deep and overflow the stack.

Cycle detection
In a directed graph, DFS finds a cycle when it meets an edge into a vertex that is still on the current call stack. Such an edge is called a back edge. An edge into a vertex that is already finished is harmless.

Dijkstra's algorithm
Dijkstra's algorithm finds shortest paths from one start when edges have weights. It repeatedly takes the unfinished vertex with the smallest known distance and makes that distance final. Then it relaxes each outgoing edge, which means checking if going through this vertex gives a shorter path. With a binary heap it runs in O((V + E) log V).

Negative weights
Dijkstra's algorithm assumes that a path never gets cheaper by getting longer. A negative edge breaks this, because a finished vertex might later turn out to have a shorter path. Bellman-Ford handles negative edges in O(V * E) and also detects negative cycles.

Topological sort
A topological order lists the vertices of a directed graph so that every edge points forward. It exists exactly when the graph has no cycle. Kahn's algorithm repeatedly removes a vertex with in-degree 0, meaning no incoming edges.

Minimum spanning trees
A minimum spanning tree connects every vertex of a weighted undirected graph with the smallest total weight. It always has V - 1 edges. Kruskal's algorithm goes through the edges from lightest to heaviest and keeps an edge if it joins two separate groups. Union-find tracks the groups.`;
