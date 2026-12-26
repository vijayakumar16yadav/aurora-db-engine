// Aurora C++20 relational executor. Input is a statement snapshot prepared by Node.
// All pointers refer to an immutable input arena for the lifetime of this process.
#ifdef AURORA_MINCRT
// Small Windows build for a standalone Clang installation without the Windows SDK.
// These are the exact C functions imported by the x64 executable.
extern "C" {
  int getchar();
  int putchar(int);
  void* calloc(unsigned long long, unsigned long long);
  [[noreturn]] void exit(int);
}
#else
#include <stdio.h>
#include <stdlib.h>
#endif

namespace {
constexpr unsigned max_bytes = 32u * 1024u * 1024u;
char input[max_bytes+2];
unsigned pos=0;
[[noreturn]] void fail() { exit(2); }
template<class T> T* pool(unsigned count) {
    auto* p=static_cast<T*>(calloc(count ? count : 1, sizeof(T)));
    if (!p) fail();
    return p;
}
const char* token() {
    while(input[pos] && input[pos]<=' ') ++pos;
    if (!input[pos]) fail();
    const char* p=input+pos;
    while(input[pos]>' ') ++pos;
    input[pos++]=0;
    return p;
}
long long number(const char* s) {
    bool neg=*s=='-';
    if (neg) ++s;
    if (!*s) fail();
    long long value=0;
    for(; *s; ++s) {
        if (*s<'0' || *s>'9' || value>900719925474099LL) fail();
        value=value*10+*s-'0';
        if (value>9007199254740991LL) fail();
    }
    return neg ? -value : value;
}
int parameter() {
    const auto n=number(token());
    if (n < -1 || n>1000000) fail();
    return static_cast<int>(n);
}
void print_number(int n) {
    if(n<0) { putchar('-'); n=-n; }
    if(n>=10) print_number(n/10);
    putchar('0'+n%10);
}
struct Cell {
    const char* text;
    long long integer;
    static Cell read() {
        auto s=token();
        if (*s=='i') return {nullptr,number(s+1)};
        if (*s=='s') return {s+1,0};
        fail();
    }
    int compare(Cell rhs) const {
        if ((text==nullptr)!=(rhs.text==nullptr)) fail();
        if (!text) return (integer>rhs.integer)-(integer<rhs.integer);
        auto a=text,b=rhs.text;
        while (*a && *a==*b) { ++a; ++b; }
        return *a-*b;
    }
};
struct Relation {
    int count, width;
    Cell* cells;
    static Relation read() {
        const int count=parameter(), width=parameter();
        if (count<0 || width<0 || width>4096 || (count && !width) ||
            static_cast<long long>(count)*width>4000000) fail();
        auto* cells=pool<Cell>(count*width);
        for(int i=0;i<count*width;i++) cells[i]=Cell::read();
        return {count,width,cells};
    }
    Cell get(int r,int c) const {
        if (r<0 || r>=count || c<0 || c>=width) fail();
        return cells[r*width+c];
    }
};

bool matches(int cmp,const char* op) {
    switch (*op) {
        case '=': return cmp==0;
        case '!': return cmp!=0;
        case '<': return op[1]=='>' ? cmp!=0 : op[1]=='=' ? cmp<=0 : cmp<0;
        case '>': return op[1]=='=' ? cmp>=0 : cmp>0;
        default: fail();
    }
}

// Stable merge sort on IDs, without copying the underlying text fields.
template<class T> void stable_sort_ids(T* rows,int count,auto less) {
    if(count<2) return;
    auto* work=pool<T>(count);
    for(int w=1;w<count;w*=2) {
        for(int base=0;base<count;base+=2*w) {
            int a=base,b=base+w;
            const int mid=b<count?b:count;
            const int end=base+2*w<count?base+2*w:count;
            for(int i=base;i<end;i++)
                work[i]=(b<end && (a>=mid || less(rows[b],rows[a]))) ? rows[b++] : rows[a++];
        }
        for(int i=0;i<count;i++) rows[i]=work[i];
    }
}
struct Pair { int left,right; };

void run() {
    unsigned length=0;
    for(int c=getchar(); c!=-1; c=getchar()) {
        if (length>=max_bytes || c==0) fail();
        input[length++]=static_cast<char>(c);
    }
    const int filter=parameter();
    const char* op=token();
    const Cell operand=Cell::read();
    const int lk=parameter(),rk=parameter(),order=parameter(),reverse=parameter(),limit=parameter();
    const auto left=Relation::read(), right=Relation::read();
    if ((lk<0)!=(rk<0) || limit<0 || limit>500) fail();
    int* index=pool<int>(right.count);
    for(int i=0;i<right.count;i++) index[i]=i;
    if (rk>=0) stable_sort_ids(index,right.count,[&](int a,int b) {
        return right.get(a,rk).compare(right.get(b,rk))<0;
    });
    auto* out=pool<Pair>(lk<0?left.count:100000);
    int count=0;
    for(int i=0;i<left.count;i++) {
        if (filter>=0 && !matches(left.get(i,filter).compare(operand),op)) continue;
        if (lk<0) { out[count++]={i,-1}; continue; }
        const Cell target=left.get(i,lk);
        int lo=0,hi=right.count;
        while (lo<hi) {
            int mid=(lo+hi)/2;
            if (right.get(index[mid],rk).compare(target)<0) lo=mid+1;
            else hi=mid;
        }
        while (lo<right.count && right.get(index[lo],rk).compare(target)==0) {
            if(count>=100000) fail();
            out[count++]={i,index[lo++]};
        }
    }
    if (order>=0) {
        const auto key=[&](Pair p) {
            if(order<left.width) return left.get(p.left,order);
            const int flat=order-left.width;
            return right.get(p.right,flat+(flat>=rk));
        };
        stable_sort_ids(out,count,[&](Pair a,Pair b) {
            const int d=key(a).compare(key(b));
            return reverse ? d>0 : d<0;
        });
    }
    print_number(count); putchar('\n');
    for(int i=0;i<count && i<limit;i++) {
        print_number(out[i].left); putchar(' ');
        print_number(out[i].right); putchar('\n');
    }
}
}
#ifdef AURORA_MINCRT
extern "C" void aurora_main() { run(); exit(0); }
#else
int main() { run(); return 0; }
#endif
