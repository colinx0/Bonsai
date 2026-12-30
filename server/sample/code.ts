/** Programs used by the sample project. They go through the same sandbox as AI code. */
export const BFS_CODE = `from collections import deque

graph = {
    "a": ["b", "d", "e"],
    "b": ["a", "c"],
    "c": ["b", "d"],
    "d": ["a", "c"],
    "e": ["a"],
}

def bfs(start):
    dist = {start: 0}
    queue = deque([start])
    while queue:
        node = queue.popleft()
        for other in graph[node]:
            if other not in dist:
                dist[other] = dist[node] + 1
                queue.append(other)
    return dist

print(bfs("a"))`;

export const BUG_FIXED = `from collections import deque

graph = {"a": ["b", "c"], "b": ["d"], "c": ["e"], "d": ["f"], "e": ["f"], "f": []}

def visit_order(start):
    seen = {start}
    queue = deque([start])
    order = []
    while queue:
        node = queue.popleft()
        order.append(node)
        for other in graph[node]:
            if other not in seen:
                seen.add(other)
                queue.append(other)
    return order

print(visit_order("a"))`;
export const BUG_BROKEN = BUG_FIXED.replace("queue.popleft()", "queue.pop()");

export const TRACE_CODE = `def count_paths(graph, node, goal):
    if node == goal:
        return 1
    total = 0
    for other in graph[node]:
        total += count_paths(graph, other, goal)
    return total

graph = {"a": ["b", "c"], "b": ["d"], "c": ["d"], "d": []}
print(count_paths(graph, "a", "d"))`;
