// C++20 relational executor. Node handles SQL binding, locks and transaction visibility.
// Each input represents an immutable statement snapshot. Output is a stream of row IDs.
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>
#include <variant>
#include <utility>
#include <vector>

using Cell = std::variant<std::int64_t, std::string>;
using Row = std::vector<Cell>;
using Relation = std::vector<Row>;

template<class T> T read() {
    T value{};
    if (!(std::cin >> value)) throw std::runtime_error("Incomplete input");
    return value;
}
Cell cell() {
    const auto token = read<std::string>();
    if (token.front() == 's') return token.substr(1);
    if (token.front() == 'i') return static_cast<std::int64_t>(std::stoll(token.substr(1)));
    throw std::runtime_error("Invalid cell");
}
Relation relation() {
    auto count = read<unsigned>();
    auto width = read<unsigned>();
    if (count > 1000000 || width > 4096) throw std::runtime_error("Relation exceeds limits");
    Relation rows;
    for (unsigned i=0; i<count; ++i) {
        Row row;
        for (unsigned j=0; j<width; ++j) row.push_back(cell());
        rows.push_back(std::move(row));
    }
    return rows;
}
bool matches(const Cell& a,const std::string& op,const Cell& b) {
    if (a.index()!=b.index()) throw std::runtime_error("Incompatible comparison");
    if (op=="=") return a==b;
    if (op=="!=" || op=="<>") return a!=b;
    if (op=="<") return a<b;
    if (op==">") return a>b;
    if (op=="<=") return a<=b;
    if (op==">=") return a>=b;
    throw std::runtime_error("Invalid comparison");
}
struct Pair { int left; int right; };

int main() try {
    const int filter=read<int>();
    const auto op=read<std::string>();
    const Cell operand=cell();
    const int leftKey=read<int>(), rightKey=read<int>();
    const int order=read<int>(), reverse=read<int>();
    const auto limit=read<unsigned>();
    const auto left=relation(), right=relation();
    std::multimap<Cell,int> index;
    if (rightKey>=0) {
        for (int r=0; r<static_cast<int>(right.size()); ++r)
            index.emplace(right[r].at(rightKey),r);
    }
    std::vector<Pair> output;
    for (int i=0; i<static_cast<int>(left.size()); ++i) {
        if (filter>=0 && !matches(left[i].at(filter),op,operand)) continue;
        if (leftKey<0) output.push_back({i,-1});
        else {
            const auto [first,last]=index.equal_range(left[i].at(leftKey));
            for (auto it=first; it!=last; ++it) {
                if (output.size()>=100000) throw std::runtime_error("Join exceeds 100000 matches");
                output.push_back({i,it->second});
            }
        }
    }
    // Sort IDs only. Avoid copying rows and preserve source order on ties.
    if (order>=0) {
        const auto key=[&](Pair ref) -> const Cell& {
            const auto width=static_cast<int>(left.at(ref.left).size());
            if (order<width) return left.at(ref.left).at(order);
            const int flat=order-width;
            return right.at(ref.right).at(flat+(flat>=rightKey));
        };
        std::stable_sort(output.begin(),output.end(),[&](Pair a,Pair b){
            return reverse ? key(a)>key(b) : key(a)<key(b);
        });
    }
    std::cout << output.size() << '\n';
    for (std::size_t i=0; i<output.size() && i<limit; ++i) {
        const auto& row=output[i];
        std::cout << row.left << ' ' << row.right << '\n';
    }
    return 0;
} catch(const std::exception& e) {
    std::cerr << e.what() << '\n';
    return 1;
}
