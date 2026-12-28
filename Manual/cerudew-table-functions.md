# 表計算の関数一覧

[表の操作とファイル参照](inline-tables.md) ・ [マニュアル](README.md)

入力候補に表示される 492 種類の関数名を掲載。旧版との互換名を含む。角括弧は省略できる引数、… は繰り返しを表す。

下の表の F2 に各例を個別に入力する。配列の結果は左上の値を示す。数値の末尾は表示桁数で変わる。Google スプレッドシートの項目では Google 方式、それ以外では Excel 方式を使用した。

| A | B | C | D | E | F |
| --- | --- | --- | --- | --- | --- |
| 1 | 10 | Red | | | |
| 2 | 20 | Blue | | | |
| 3 | 30 | Red | | | |

## 分類

- [数学・三角関数](#数学三角関数)（78）
- [論理・情報](#論理情報)（30）
- [検索・参照](#検索参照)（20）
- [配列](#配列)（21）
- [文字列](#文字列)（37）
- [日付・時刻](#日付時刻)（25）
- [統計](#統計)（62）
- [分布・検定](#分布検定)（43）
- [財務](#財務)（42）
- [工学](#工学)（52）
- [データベース](#データベース)（12）
- [互換名](#互換名)（39）
- [Google スプレッドシートの関数](#google-スプレッドシートの関数)（31）

## 数学・三角関数

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `SUM(number,…)` | `=SUM(A2:A4)` | `6` |
| `SUMIF(range,criteria,[sum_range])` | `=SUMIF(A2:A4,">1",B2:B4)` | `50` |
| `SUMIFS(sum_range,range,criteria,…)` | `=SUMIFS(B2:B4,C2:C4,"Red")` | `40` |
| `SUMPRODUCT(array,…)` | `=SUMPRODUCT(A2:A4,B2:B4)` | `140` |
| `SUMSQ(number,…)` | `=SUMSQ(A2:A4)` | `14` |
| `SUMX2MY2(x,y)` | `=SUMX2MY2(B2:B4,A2:A4)` | `1386` |
| `SUMX2PY2(x,y)` | `=SUMX2PY2(B2:B4,A2:A4)` | `1414` |
| `SUMXMY2(x,y)` | `=SUMXMY2(A2:A4,B2:B4)` | `1134` |
| `PRODUCT(number,…)` | `=PRODUCT(A2:A4)` | `6` |
| `SUBTOTAL(function_num,ref,…)` | `=SUBTOTAL(9,B2:B4)` | `60` |
| `ABS(number)` | `=ABS(-3)` | `3` |
| `SIGN(number)` | `=SIGN(-3)` | `-1` |
| `INT(number)` | `=INT(-2.2)` | `-3` |
| `TRUNC(number,[digits])` | `=TRUNC(-2.5)` | `-2` |
| `ROUND(number,digits)` | `=ROUND(123.456,2)` | `123.46` |
| `ROUNDDOWN(number,digits)` | `=ROUNDDOWN(1.89,1)` | `1.8` |
| `ROUNDUP(number,digits)` | `=ROUNDUP(1.81,1)` | `1.9` |
| `MROUND(number,multiple)` | `=MROUND(13,5)` | `15` |
| `CEILING(number,significance)` | `=CEILING(3.1,2)` | `4` |
| `CEILING.MATH(number,[significance],[mode])` | `=CEILING.MATH(-3.1)` | `-3` |
| `CEILING.PRECISE(number,[significance])` | `=CEILING.PRECISE(-3.1)` | `-3` |
| `FLOOR(number,significance)` | `=FLOOR(3.1,2)` | `2` |
| `FLOOR.MATH(number,[significance],[mode])` | `=FLOOR.MATH(-3.1)` | `-4` |
| `FLOOR.PRECISE(number,[significance])` | `=FLOOR.PRECISE(3.1)` | `3` |
| `MOD(number,divisor)` | `=MOD(13,5)` | `3` |
| `QUOTIENT(numerator,denominator)` | `=QUOTIENT(17,5)` | `3` |
| `EVEN(number)` | `=EVEN(3)` | `4` |
| `ODD(number)` | `=ODD(2)` | `3` |
| `POWER(number,power)` | `=POWER(3,4)` | `81` |
| `SQRT(number)` | `=SQRT(121)` | `11` |
| `SQRTPI(number)` | `=SQRTPI(1)` | `1.772453851` |
| `PI()` | `=PI()` | `3.141592654` |
| `EXP(number)` | `=EXP(1)` | `2.718281828` |
| `LN(number)` | `=LN(EXP(1))` | `1` |
| `LOG(number,[base])` | `=LOG(64,2)` | `6` |
| `LOG10(number)` | `=LOG10(1000)` | `3` |
| `GCD(number,…)` | `=GCD(24,36)` | `12` |
| `LCM(number,…)` | `=LCM(12,18)` | `36` |
| `COMBIN(n,k)` | `=COMBIN(5,2)` | `10` |
| `COMBINA(n,k)` | `=COMBINA(3,2)` | `6` |
| `FACT(number)` | `=FACT(5)` | `120` |
| `FACTDOUBLE(number)` | `=FACTDOUBLE(7)` | `105` |
| `MULTINOMIAL(number,…)` | `=MULTINOMIAL(2,3)` | `10` |
| `BASE(number,radix,[min_length])` | `=BASE(15,16)` | `F` |
| `DECIMAL(text,radix)` | `=DECIMAL("FF",16)` | `255` |
| `ROMAN(number,[form])` | `=ROMAN(42)` | `XLII` |
| `ARABIC(text)` | `=ARABIC("XLII")` | `42` |
| `RAND()` | `=RAND()` | 0以上1未満 |
| `RANDARRAY([rows],[cols],[min],[max],[whole])` | `=RANDARRAY(2,1)` | 0以上1未満 |
| `RANDBETWEEN(bottom,top)` | `=RANDBETWEEN(5,5)` | `5` |
| `RADIANS(degrees)` | `=RADIANS(180)` | `3.141592654` |
| `DEGREES(angle)` | `=DEGREES(PI())` | `180` |
| `COS(angle)` | `=COS(0)` | `1` |
| `SIN(angle)` | `=SIN(0)` | `0` |
| `TAN(angle)` | `=TAN(0)` | `0` |
| `ACOS(number)` | `=ACOS(1)` | `0` |
| `ASIN(number)` | `=ASIN(0)` | `0` |
| `ATAN(number)` | `=ATAN(1)` | `0.785398163` |
| `ATAN2(x,y)` | `=ATAN2(1,1)` | `0.785398163` |
| `COT(angle)` | `=COT(PI()/4)` | `1` |
| `ACOT(number)` | `=ACOT(1)` | `0.785398163` |
| `SEC(angle)` | `=SEC(0)` | `1` |
| `CSC(angle)` | `=CSC(PI()/2)` | `1` |
| `COSH(number)` | `=COSH(0)` | `1` |
| `SINH(number)` | `=SINH(0)` | `0` |
| `TANH(number)` | `=TANH(0)` | `0` |
| `ACOSH(number)` | `=ACOSH(1)` | `0` |
| `ASINH(number)` | `=ASINH(0)` | `0` |
| `ATANH(number)` | `=ATANH(0)` | `0` |
| `COTH(number)` | `=COTH(1)` | `1.313035285` |
| `ACOTH(number)` | `=ACOTH(2)` | `0.549306144` |
| `SECH(number)` | `=SECH(0)` | `1` |
| `CSCH(number)` | `=CSCH(1)` | `0.850918128` |
| `SERIESSUM(x,n,m,coefficients)` | `=SERIESSUM(1,1,1,A2:A4)` | `6` |
| `MDETERM(array)` | `=MDETERM({1,2;3,4})` | `-2` |
| `MINVERSE(array)` | `=MINVERSE({2,0;0,2})` | `0.5` |
| `MUNIT(dimension)` | `=MUNIT(2)` | `1` |
| `MMULT(a,b)` | `=MMULT({1,2},{3;4})` | `11` |

## 論理・情報

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `IF(test,then,[else])` | `=IF(A2=1,"OK","NG")` | `OK` |
| `IFS(test,value,…)` | `=IFS(A2>10,0,A2=1,2)` | `2` |
| `IFERROR(value,fallback)` | `=IFERROR(1/0,0)` | `0` |
| `IFNA(value,fallback)` | `=IFNA(NA(),"none")` | `none` |
| `SWITCH(value,case,result,…)` | `=SWITCH(A2,1,"one","other")` | `one` |
| `AND(test,…)` | `=AND(TRUE,FALSE)` | `FALSE` |
| `OR(test,…)` | `=OR(TRUE,FALSE)` | `TRUE` |
| `NOT(test)` | `=NOT(FALSE)` | `TRUE` |
| `XOR(test,…)` | `=XOR(TRUE,TRUE)` | `FALSE` |
| `TRUE()` | `=TRUE()` | `TRUE` |
| `FALSE()` | `=FALSE()` | `FALSE` |
| `LET(name,value,expression)` | `=LET(amount,10,amount*2)` | `20` |
| `LAMBDA(parameter,expression)` | `=LAMBDA(n,n*2)(3)` | `6` |
| `ISBLANK(value)` | `=ISBLANK(D2)` | `TRUE` |
| `ISNUMBER(value)` | `=ISNUMBER(A2)` | `TRUE` |
| `ISTEXT(value)` | `=ISTEXT(C2)` | `TRUE` |
| `ISNONTEXT(value)` | `=ISNONTEXT(A2)` | `TRUE` |
| `ISLOGICAL(value)` | `=ISLOGICAL(TRUE)` | `TRUE` |
| `ISREF(value)` | `=ISREF(B2)` | `TRUE` |
| `ISFORMULA(ref)` | `=ISFORMULA(C2)` | `FALSE` |
| `ISERROR(value)` | `=ISERROR(1/0)` | `TRUE` |
| `ISERR(value)` | `=ISERR(NA())` | `FALSE` |
| `ISNA(value)` | `=ISNA(NA())` | `TRUE` |
| `ISEVEN(number)` | `=ISEVEN(4)` | `TRUE` |
| `ISODD(number)` | `=ISODD(3)` | `TRUE` |
| `ERROR.TYPE(error)` | `=ERROR.TYPE(1/0)` | `2` |
| `NA()` | `=NA()` | `#N/A` |
| `TYPE(value)` | `=TYPE(A2)` | `1` |
| `N(value)` | `=N(TRUE)` | `1` |
| `T(value)` | `=T("OK")` | `OK` |

## 検索・参照

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `XLOOKUP(value,lookup,return,[missing],[match],[search])` | `=XLOOKUP(2,A2:A4,B2:B4)` | `20` |
| `VLOOKUP(value,table,column,[approximate])` | `=VLOOKUP(2,A2:B4,2,FALSE)` | `20` |
| `HLOOKUP(value,table,row,[approximate])` | `=HLOOKUP(10,A2:B4,2,FALSE)` | `20` |
| `LOOKUP(value,lookup,[result])` | `=LOOKUP(2,A2:A4,B2:B4)` | `20` |
| `INDEX(array,row,[column])` | `=INDEX(B2:B4,2)` | `20` |
| `MATCH(value,array,[mode])` | `=MATCH(2,A2:A4,0)` | `2` |
| `XMATCH(value,array,[mode],[search])` | `=XMATCH(3,A2:A4)` | `3` |
| `CHOOSE(index,value,…)` | `=CHOOSE(2,"A","B")` | `B` |
| `CHOOSECOLS(array,col,…)` | `=CHOOSECOLS(A2:C4,2)` | `10` |
| `CHOOSEROWS(array,row,…)` | `=CHOOSEROWS(A2:C4,2)` | `2` |
| `OFFSET(ref,rows,cols,[height],[width])` | `=OFFSET(A2,1,1)` | `20` |
| `INDIRECT(text,[a1])` | `=INDIRECT("B3")` | `20` |
| `ROW([reference])` | `=ROW(A2)` | `2` |
| `ROWS(array)` | `=ROWS(A2:C4)` | `3` |
| `COLUMN([reference])` | `=COLUMN(C2)` | `3` |
| `COLUMNS(array)` | `=COLUMNS(A2:C4)` | `3` |
| `ADDRESS(row,column,[abs],[a1],[sheet])` | `=ADDRESS(2,3)` | `$C$2` |
| `AREAS(reference)` | `=AREAS(A2:A4)` | `1` |
| `SHEET([reference])` | `=SHEET()` | `1` |
| `SHEETS([reference])` | `=SHEETS()` | `1` |

## 配列

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `FILTER(array,include,[empty])` | `=FILTER(A2:A4,B2:B4>10)` | `2` |
| `SORT(array,[index],[order],[by_col])` | `=SORT(A2:A4,1,-1)` | `3` |
| `SORTBY(array,by,[order],…)` | `=SORTBY(A2:A4,B2:B4,-1)` | `3` |
| `UNIQUE(array,[by_col],[once])` | `=UNIQUE(C2:C4)` | `Red` |
| `TRANSPOSE(array)` | `=TRANSPOSE(A2:C4)` | `1` |
| `SEQUENCE(rows,[columns],[start],[step])` | `=SEQUENCE(3,2,10,5)` | `10` |
| `TAKE(array,rows,[columns])` | `=TAKE(B2:B4,-1)` | `30` |
| `DROP(array,rows,[columns])` | `=DROP(B2:B4,1)` | `20` |
| `VSTACK(array,…)` | `=VSTACK(A2:A4,B2:B4)` | `1` |
| `HSTACK(array,…)` | `=HSTACK(A2:A4,B2:B4)` | `1` |
| `WRAPROWS(vector,count,[pad])` | `=WRAPROWS(A2:A4,2,"")` | `1` |
| `WRAPCOLS(vector,count,[pad])` | `=WRAPCOLS(A2:A4,2,"")` | `1` |
| `TOROW(array,[ignore],[scan])` | `=TOROW(A2:B4)` | `1` |
| `TOCOL(array,[ignore],[scan])` | `=TOCOL(A2:B4)` | `1` |
| `EXPAND(array,rows,[columns],[pad])` | `=EXPAND(A2:A4,4,2,0)` | `1` |
| `MAP(array,lambda)` | `=MAP(A2:A4,LAMBDA(n,n+10))` | `11` |
| `BYCOL(array,lambda)` | `=BYCOL(A2:B4,LAMBDA(col,SUM(col)))` | `6` |
| `BYROW(array,lambda)` | `=BYROW(A2:B4,LAMBDA(rw,SUM(rw)))` | `11` |
| `REDUCE(initial,array,lambda)` | `=REDUCE(0,A2:A4,LAMBDA(acc,n,acc+n))` | `6` |
| `SCAN(initial,array,lambda)` | `=SCAN(0,A2:A4,LAMBDA(acc,n,acc+n))` | `1` |
| `MAKEARRAY(rows,cols,lambda)` | `=MAKEARRAY(2,2,LAMBDA(rr,cc,rr+cc))` | `2` |

## 文字列

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `CONCAT(text,…)` | `=CONCAT(C2,C3)` | `RedBlue` |
| `CONCATENATE(text,…)` | `=CONCATENATE("A","B")` | `AB` |
| `TEXTJOIN(delimiter,ignore_empty,text,…)` | `=TEXTJOIN("-",TRUE,C2:C4)` | `Red-Blue-Red` |
| `TEXTSPLIT(text,col_delimiter,[row_delimiter])` | `=TEXTSPLIT("A,B",",")` | `A` |
| `TEXTBEFORE(text,delimiter,[instance])` | `=TEXTBEFORE("abc.def",".")` | `abc` |
| `TEXTAFTER(text,delimiter,[instance])` | `=TEXTAFTER("abc.def",".")` | `def` |
| `TEXT(value,format)` | `=TEXT(0.125,"0.0%")` | `12.5%` |
| `VALUE(text)` | `=VALUE("123")` | `123` |
| `VALUETOTEXT(value,[format])` | `=VALUETOTEXT(42)` | `42` |
| `ARRAYTOTEXT(array,[format])` | `=ARRAYTOTEXT(A2:A4)` | `1, 2, 3` |
| `LEFT(text,[count])` | `=LEFT("東京駅",2)` | `東京` |
| `RIGHT(text,[count])` | `=RIGHT("東京駅",1)` | `駅` |
| `MID(text,start,count)` | `=MID("abc",2,1)` | `b` |
| `LEN(text)` | `=LEN("東京駅")` | `3` |
| `FIND(find,text,[start])` | `=FIND("B","ABC")` | `2` |
| `SEARCH(find,text,[start])` | `=SEARCH("b","ABC")` | `2` |
| `REPLACE(text,start,count,new_text)` | `=REPLACE("ABCDE",2,2,"X")` | `AXDE` |
| `SUBSTITUTE(text,old,new,[instance])` | `=SUBSTITUTE("a-b","-","/")` | `a/b` |
| `REPT(text,count)` | `=REPT("ab",2)` | `abab` |
| `LOWER(text)` | `=LOWER("ABC")` | `abc` |
| `UPPER(text)` | `=UPPER("abc")` | `ABC` |
| `PROPER(text)` | `=PROPER("new york")` | `New York` |
| `TRIM(text)` | `=TRIM("  a  b  ")` | `a b` |
| `CLEAN(text)` | `=CLEAN("A"&CHAR(10)&"B")` | `AB` |
| `EXACT(a,b)` | `=EXACT("a","A")` | `FALSE` |
| `CODE(text)` | `=CODE("A")` | `65` |
| `CHAR(number)` | `=CHAR(65)` | `A` |
| `UNICODE(text)` | `=UNICODE("あ")` | `12354` |
| `UNICHAR(number)` | `=UNICHAR(12354)` | `あ` |
| `NUMBERVALUE(text,[decimal],[group])` | `=NUMBERVALUE("1.234,50",",",".")` | `1234.5` |
| `DOLLAR(number,[decimals])` | `=DOLLAR(1234,2)` | `$1,234.00` |
| `FIXED(number,[decimals],[no_commas])` | `=FIXED(1234.5,2)` | `1,234.50` |
| `REGEXEXTRACT(text,pattern)` | `=REGEXEXTRACT("abc123","[0-9]+")` | `123` |
| `REGEXREPLACE(text,pattern,replacement)` | `=REGEXREPLACE("A12","[0-9]+","x")` | `Ax` |
| `REGEXTEST(text,pattern)` | `=REGEXTEST("ABC","^A")` | `TRUE` |
| `ENCODEURL(text)` | `=ENCODEURL("a b")` | `a%20b` |
| `ASC(text)` | `=ASC("ＡＢＣ")` | `ABC` |

## 日付・時刻

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `DATE(year,month,day)` | `=DATE(2024,1,1)` | `45292` |
| `TIME(hour,minute,second)` | `=TIME(12,0,0)` | `0.5` |
| `TODAY()` | `=TODAY()` | 現在の日付・時刻のシリアル値 |
| `NOW()` | `=NOW()` | 現在の日付・時刻のシリアル値 |
| `YEAR(date)` | `=YEAR(DATE(2024,2,29))` | `2024` |
| `MONTH(date)` | `=MONTH(45292)` | `1` |
| `DAY(date)` | `=DAY(45292)` | `1` |
| `HOUR(time)` | `=HOUR(0.5)` | `12` |
| `MINUTE(time)` | `=MINUTE(TIME(10,15,20))` | `15` |
| `SECOND(time)` | `=SECOND(TIME(10,15,20))` | `20` |
| `DATEVALUE(text)` | `=DATEVALUE("2024-01-01")` | `45292` |
| `TIMEVALUE(text)` | `=TIMEVALUE("12:00")` | `0.5` |
| `DATEDIF(start,end,unit)` | `=DATEDIF(45292,45323,"D")` | `31` |
| `DAYS(end,start)` | `=DAYS(45323,45292)` | `31` |
| `DAYS360(start,end,[method])` | `=DAYS360(45292,45323)` | `30` |
| `EDATE(start,months)` | `=EDATE(45292,1)` | `45323` |
| `EOMONTH(start,months)` | `=EOMONTH(45292,0)` | `45322` |
| `WEEKDAY(date,[type])` | `=WEEKDAY(45292,2)` | `1` |
| `WEEKNUM(date,[type])` | `=WEEKNUM(45292)` | `1` |
| `ISOWEEKNUM(date)` | `=ISOWEEKNUM(45292)` | `1` |
| `YEARFRAC(start,end,[basis])` | `=YEARFRAC(45292,45323,0)` | `0.083333333` |
| `WORKDAY(start,days,[holidays])` | `=WORKDAY(45292,5)` | `45299` |
| `WORKDAY.INTL(start,days,[weekend],[holidays])` | `=WORKDAY.INTL(45292,5,1)` | `45299` |
| `NETWORKDAYS(start,end,[holidays])` | `=NETWORKDAYS(45292,45298)` | `5` |
| `NETWORKDAYS.INTL(start,end,[weekend],[holidays])` | `=NETWORKDAYS.INTL(45292,45298,1)` | `5` |

## 統計

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `COUNT(value,…)` | `=COUNT(A2:C4)` | `6` |
| `COUNTA(value,…)` | `=COUNTA(A2:C4)` | `9` |
| `COUNTBLANK(range)` | `=COUNTBLANK(D2:E4)` | `6` |
| `COUNTIF(range,criteria)` | `=COUNTIF(C2:C4,"Red")` | `2` |
| `COUNTIFS(range,criteria,…)` | `=COUNTIFS(C2:C4,"Red",B2:B4,">10")` | `1` |
| `AVERAGE(number,…)` | `=AVERAGE(B2:B4)` | `20` |
| `AVERAGEA(value,…)` | `=AVERAGEA(1,TRUE,0)` | `0.666666667` |
| `AVERAGEIF(range,criteria,[average_range])` | `=AVERAGEIF(A2:A4,">1",B2:B4)` | `25` |
| `AVERAGEIFS(average_range,range,criteria,…)` | `=AVERAGEIFS(B2:B4,C2:C4,"Red")` | `20` |
| `MIN(number,…)` | `=MIN(B2:B4)` | `10` |
| `MAX(number,…)` | `=MAX(B2:B4)` | `30` |
| `MINA(value,…)` | `=MINA(1,FALSE,3)` | `0` |
| `MAXA(value,…)` | `=MAXA(0,TRUE,-1)` | `1` |
| `MAXIFS(max_range,range,criteria,…)` | `=MAXIFS(A2:A4,B2:B4,"<30")` | `2` |
| `MINIFS(min_range,range,criteria,…)` | `=MINIFS(B2:B4,A2:A4,">1")` | `20` |
| `MEDIAN(number,…)` | `=MEDIAN(1,10,3)` | `3` |
| `MODE.SNGL(number,…)` | `=MODE.SNGL(1,1,2)` | `1` |
| `MODE.MULT(number,…)` | `=MODE.MULT(1,1,2,2)` | `1` |
| `LARGE(array,k)` | `=LARGE(A2:A4,2)` | `2` |
| `SMALL(array,k)` | `=SMALL(B2:B4,2)` | `20` |
| `RANK.EQ(number,ref,[order])` | `=RANK.EQ(3,A2:A4)` | `1` |
| `RANK.AVG(number,ref,[order])` | `=RANK.AVG(2,A2:A4)` | `2` |
| `PERCENTILE.INC(array,k)` | `=PERCENTILE.INC(A2:A4,0.5)` | `2` |
| `PERCENTILE.EXC(array,k)` | `=PERCENTILE.EXC(A2:A4,0.5)` | `2` |
| `PERCENTRANK.INC(array,x,[digits])` | `=PERCENTRANK.INC(A2:A4,2)` | `0.5` |
| `PERCENTRANK.EXC(array,x,[digits])` | `=PERCENTRANK.EXC(A2:A4,2)` | `0.5` |
| `QUARTILE.INC(array,quart)` | `=QUARTILE.INC(A2:A4,1)` | `1.5` |
| `QUARTILE.EXC(array,quart)` | `=QUARTILE.EXC(A2:A4,1)` | `1` |
| `STDEV.S(number,…)` | `=STDEV.S(A2:A4)` | `1` |
| `STDEV.P(number,…)` | `=STDEV.P(A2:A4)` | `0.816496581` |
| `STDEVA(value,…)` | `=STDEVA(A2:A4)` | `1` |
| `STDEVPA(value,…)` | `=STDEVPA(A2:A4)` | `0.816496581` |
| `VAR.S(number,…)` | `=VAR.S(A2:A4)` | `1` |
| `VAR.P(number,…)` | `=VAR.P(A2:A4)` | `0.666666667` |
| `VARA(value,…)` | `=VARA(A2:A4)` | `1` |
| `VARPA(value,…)` | `=VARPA(A2:A4)` | `0.666666667` |
| `GEOMEAN(number,…)` | `=GEOMEAN(4,9)` | `6` |
| `HARMEAN(number,…)` | `=HARMEAN(1,2)` | `1.333333333` |
| `AVEDEV(number,…)` | `=AVEDEV(A2:A4)` | `0.666666667` |
| `DEVSQ(number,…)` | `=DEVSQ(A2:A4)` | `2` |
| `TRIMMEAN(array,percent)` | `=TRIMMEAN(A2:A4,0.2)` | `2` |
| `SKEW(number,…)` | `=SKEW(A2:A4)` | `0` |
| `SKEW.P(number,…)` | `=SKEW.P(A2:A4)` | `0` |
| `KURT(number,…)` | `=KURT(1,2,3,4,5)` | `-1.2` |
| `CORREL(a,b)` | `=CORREL(A2:A4,B2:B4)` | `1` |
| `PEARSON(a,b)` | `=PEARSON(A2:A4,B2:B4)` | `1` |
| `COVARIANCE.P(a,b)` | `=COVARIANCE.P(A2:A4,B2:B4)` | `6.666666667` |
| `COVARIANCE.S(a,b)` | `=COVARIANCE.S(A2:A4,B2:B4)` | `10` |
| `SLOPE(y,x)` | `=SLOPE(B2:B4,A2:A4)` | `10` |
| `INTERCEPT(y,x)` | `=INTERCEPT(B2:B4,A2:A4)` | `0` |
| `RSQ(y,x)` | `=RSQ(B2:B4,A2:A4)` | `1` |
| `STEYX(y,x)` | `=STEYX(B2:B4,A2:A4)` | `0` |
| `FORECAST.LINEAR(x,y_range,x_range)` | `=FORECAST.LINEAR(4,B2:B4,A2:A4)` | `40` |
| `TREND(y,x,[new_x])` | `=TREND(B2:B4,A2:A4,4)` | `40` |
| `LINEST(y,[x],[const],[stats])` | `=LINEST(B2:B4,A2:A4)` | `10` |
| `GROWTH(y,x,[new_x])` | `=GROWTH({2;4;8},A2:A4,4)` | `16` |
| `LOGEST(y,[x],[const],[stats])` | `=LOGEST({2;4;8},A2:A4)` | `2` |
| `FREQUENCY(data,bins)` | `=FREQUENCY(A2:A4,{2;3})` | `2` |
| `STANDARDIZE(x,mean,stddev)` | `=STANDARDIZE(5,3,2)` | `1` |
| `PERMUT(number,chosen)` | `=PERMUT(5,2)` | `20` |
| `PERMUTATIONA(number,chosen)` | `=PERMUTATIONA(5,2)` | `25` |
| `PROB(x,p,lower,[upper])` | `=PROB({1,2},{0.4,0.6},1)` | `0.4` |

## 分布・検定

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `BETA.DIST(x,alpha,beta,cumulative,[a],[b])` | `=BETA.DIST(0.5,2,2,TRUE)` | `0.5` |
| `BETA.INV(probability,alpha,beta,[a],[b])` | `=BETA.INV(0.5,2,2)` | `0.5` |
| `BINOM.DIST(successes,trials,p,cumulative)` | `=BINOM.DIST(1,2,0.5,FALSE)` | `0.5` |
| `BINOM.DIST.RANGE(trials,p,low,[high])` | `=BINOM.DIST.RANGE(2,0.5,1,2)` | `0.75` |
| `BINOM.INV(trials,p,alpha)` | `=BINOM.INV(2,0.5,0.6)` | `1` |
| `CHISQ.DIST(x,df,cumulative)` | `=CHISQ.DIST(2,2,TRUE)` | `0.632120559` |
| `CHISQ.DIST.RT(x,df)` | `=CHISQ.DIST.RT(2,2)` | `0.367879441` |
| `CHISQ.INV(p,df)` | `=CHISQ.INV(0.5,2)` | `1.386294361` |
| `CHISQ.INV.RT(p,df)` | `=CHISQ.INV.RT(0.5,2)` | `1.386294361` |
| `CHISQ.TEST(actual,expected)` | `=CHISQ.TEST({2,3;4,5},{2,3;4,5})` | `1` |
| `CONFIDENCE.NORM(alpha,stddev,size)` | `=CONFIDENCE.NORM(0.05,1,100)` | `0.195996398` |
| `CONFIDENCE.T(alpha,stddev,size)` | `=CONFIDENCE.T(0.05,1,10)` | `0.715356906` |
| `EXPON.DIST(x,lambda,cumulative)` | `=EXPON.DIST(1,1,TRUE)` | `0.632120559` |
| `F.DIST(x,df1,df2,cumulative)` | `=F.DIST(1,5,5,TRUE)` | `0.5` |
| `F.DIST.RT(x,df1,df2)` | `=F.DIST.RT(1,5,5)` | `0.5` |
| `F.INV(p,df1,df2)` | `=F.INV(0.5,5,5)` | `1` |
| `F.INV.RT(p,df1,df2)` | `=F.INV.RT(0.5,5,5)` | `1` |
| `F.TEST(a,b)` | `=F.TEST(A2:A4,A2:A4)` | `1` |
| `FISHER(x)` | `=FISHER(0.5)` | `0.549306144` |
| `FISHERINV(y)` | `=FISHERINV(0)` | `0` |
| `GAMMA(number)` | `=GAMMA(5)` | `24` |
| `GAMMA.DIST(x,alpha,beta,cumulative)` | `=GAMMA.DIST(1,1,1,TRUE)` | `0.632120559` |
| `GAMMA.INV(p,alpha,beta)` | `=GAMMA.INV(0.5,1,1)` | `0.693147181` |
| `GAMMALN(x)` | `=GAMMALN(3)` | `0.693147181` |
| `GAUSS(z)` | `=GAUSS(0)` | `0` |
| `HYPGEOM.DIST(sample_s,sample,population_s,population,cumulative)` | `=HYPGEOM.DIST(1,2,2,4,FALSE)` | `0.666666667` |
| `LOGNORM.DIST(x,mean,stddev,cumulative)` | `=LOGNORM.DIST(1,0,1,TRUE)` | `0.5` |
| `LOGNORM.INV(p,mean,stddev)` | `=LOGNORM.INV(0.5,0,1)` | `1` |
| `NEGBINOM.DIST(failures,successes,p,cumulative)` | `=NEGBINOM.DIST(1,1,0.5,FALSE)` | `0.25` |
| `NORM.DIST(x,mean,stddev,cumulative)` | `=NORM.DIST(0,0,1,TRUE)` | `0.5` |
| `NORM.INV(p,mean,stddev)` | `=NORM.INV(0.5,10,1)` | `10` |
| `NORM.S.DIST(z,cumulative)` | `=NORM.S.DIST(0,TRUE)` | `0.5` |
| `NORM.S.INV(p)` | `=NORM.S.INV(0.5)` | `0` |
| `PHI(x)` | `=PHI(0)` | `0.39894228` |
| `POISSON.DIST(x,mean,cumulative)` | `=POISSON.DIST(0,1,FALSE)` | `0.367879441` |
| `T.DIST(x,df,cumulative)` | `=T.DIST(0,5,TRUE)` | `0.5` |
| `T.DIST.2T(x,df)` | `=T.DIST.2T(0,5)` | `1` |
| `T.DIST.RT(x,df)` | `=T.DIST.RT(0,5)` | `0.5` |
| `T.INV(p,df)` | `=T.INV(0.5,5)` | `0` |
| `T.INV.2T(p,df)` | `=T.INV.2T(0.05,10)` | `2.228138852` |
| `T.TEST(a,b,tails,type)` | `=T.TEST(A2:A4,A2:A4,2,2)` | `1` |
| `WEIBULL.DIST(x,alpha,beta,cumulative)` | `=WEIBULL.DIST(1,1,1,TRUE)` | `0.632120559` |
| `Z.TEST(array,x,[sigma])` | `=Z.TEST(A2:A4,2,1)` | `0.5` |

## 財務

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `PMT(rate,nper,pv,[fv],[type])` | `=PMT(0,10,1000)` | `-100` |
| `IPMT(rate,period,nper,pv,[fv],[type])` | `=IPMT(0.1,1,2,1000)` | `-100` |
| `PPMT(rate,period,nper,pv,[fv],[type])` | `=PPMT(0.1,1,1,1000)` | `-1000` |
| `FV(rate,nper,pmt,[pv],[type])` | `=FV(0.1,2,0,-100)` | `121` |
| `PV(rate,nper,pmt,[fv],[type])` | `=PV(0.1,2,0,-121)` | `100` |
| `NPER(rate,pmt,pv,[fv],[type])` | `=NPER(0,-100,1000)` | `10` |
| `NPV(rate,value,…)` | `=NPV(0.1,110,121)` | `200` |
| `IRR(values,[guess])` | `=IRR({-100;110})` | `0.1` |
| `MIRR(values,finance,reinvest)` | `=MIRR({-100;110},0.1,0.1)` | `0.1` |
| `XNPV(rate,values,dates)` | `=XNPV(0.1,{-100;110},{44927;45292})` | `0` |
| `XIRR(values,dates,[guess])` | `=XIRR({-100;110},{44927;45292})` | `0.1` |
| `RATE(nper,pmt,pv,[fv],[type],[guess])` | `=RATE(2,0,-100,121)` | `0.1` |
| `EFFECT(nominal_rate,periods)` | `=EFFECT(0.1,2)` | `0.1025` |
| `NOMINAL(effective_rate,periods)` | `=NOMINAL(0.1025,2)` | `0.1` |
| `PDURATION(rate,pv,fv)` | `=PDURATION(0.1,100,121)` | `2` |
| `RRI(nper,pv,fv)` | `=RRI(2,100,121)` | `0.1` |
| `SLN(cost,salvage,life)` | `=SLN(1000,100,9)` | `100` |
| `SYD(cost,salvage,life,period)` | `=SYD(1000,100,9,1)` | `180` |
| `DB(cost,salvage,life,period,[month])` | `=DB(1000,100,1,1)` | `900` |
| `DDB(cost,salvage,life,period,[factor])` | `=DDB(1000,100,10,1)` | `200` |
| `VDB(cost,salvage,life,start,end,[factor],[no_switch])` | `=VDB(1000,100,10,0,1)` | `200` |
| `DOLLARDE(fractional,fraction)` | `=DOLLARDE(1.02,16)` | `1.125` |
| `DOLLARFR(decimal,fraction)` | `=DOLLARFR(1.125,16)` | `1.02` |
| `FVSCHEDULE(principal,schedule)` | `=FVSCHEDULE(100,{0.1,0.1})` | `121` |
| `ISPMT(rate,period,nper,pv)` | `=ISPMT(0.1,1,2,1000)` | `-50` |
| `CUMIPMT(rate,nper,pv,start,end,type)` | `=CUMIPMT(0.1,2,1000,1,1,0)` | `-100` |
| `CUMPRINC(rate,nper,pv,start,end,type)` | `=CUMPRINC(0.1,2,1000,1,2,0)` | `-1000` |
| `DISC(settlement,maturity,price,redemption,[basis])` | `=DISC(44927,45292,95,100,3)` | `0.05` |
| `PRICEDISC(settlement,maturity,discount,redemption,[basis])` | `=PRICEDISC(44927,45292,0.05,100,3)` | `95` |
| `YIELDDISC(settlement,maturity,price,redemption,[basis])` | `=YIELDDISC(44927,45292,100,105,3)` | `0.05` |
| `INTRATE(settlement,maturity,investment,redemption,[basis])` | `=INTRATE(44927,45292,100,105,3)` | `0.05` |
| `RECEIVED(settlement,maturity,investment,discount,[basis])` | `=RECEIVED(44927,45292,95,0.05,3)` | `100` |
| `TBILLPRICE(settlement,maturity,discount)` | `=TBILLPRICE(44927,45107,0.1)` | `95` |
| `TBILLYIELD(settlement,maturity,price)` | `=TBILLYIELD(44927,45107,95)` | `0.105263158` |
| `COUPNUM(settlement,maturity,frequency,[basis])` | `=COUPNUM(44927,45292,2,0)` | `2` |
| `COUPDAYS(settlement,maturity,frequency,[basis])` | `=COUPDAYS(44927,45292,2,0)` | `180` |
| `COUPDAYBS(settlement,maturity,frequency,[basis])` | `=COUPDAYBS(44927,45292,2,0)` | `0` |
| `COUPPCD(settlement,maturity,frequency,[basis])` | `=COUPPCD(44927,45292,2,0)` | `44927` |
| `COUPNCD(settlement,maturity,frequency,[basis])` | `=COUPNCD(44927,45292,2,0)` | `45108` |
| `COUPDAYSNC(settlement,maturity,frequency,[basis])` | `=COUPDAYSNC(44927,45292,2,0)` | `180` |
| `PRICE(settlement,maturity,rate,yield,redemption,frequency,[basis])` | `=PRICE(44927,45292,0.05,0.05,100,2)` | `100` |
| `YIELD(settlement,maturity,rate,price,redemption,frequency,[basis])` | `=YIELD(44927,45292,0.05,100,100,2)` | `0.05` |

## 工学

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `CONVERT(number,from_unit,to_unit)` | `=CONVERT(2,"m","cm")` | `200` |
| `DELTA(number1,[number2])` | `=DELTA(4,4)` | `1` |
| `GESTEP(number,[step])` | `=GESTEP(3,4)` | `0` |
| `BIN2DEC(number)` | `=BIN2DEC("1010")` | `10` |
| `BIN2HEX(number,[places])` | `=BIN2HEX("1010")` | `A` |
| `BIN2OCT(number,[places])` | `=BIN2OCT("1010")` | `12` |
| `DEC2BIN(number,[places])` | `=DEC2BIN(5,4)` | `0101` |
| `DEC2HEX(number,[places])` | `=DEC2HEX(255)` | `FF` |
| `DEC2OCT(number,[places])` | `=DEC2OCT(64)` | `100` |
| `OCT2DEC(number)` | `=OCT2DEC("10")` | `8` |
| `OCT2HEX(number,[places])` | `=OCT2HEX("17")` | `F` |
| `OCT2BIN(number,[places])` | `=OCT2BIN("10")` | `1000` |
| `HEX2DEC(number)` | `=HEX2DEC("FF")` | `255` |
| `HEX2BIN(number,[places])` | `=HEX2BIN("A")` | `1010` |
| `HEX2OCT(number,[places])` | `=HEX2OCT("A")` | `12` |
| `BITAND(number1,number2)` | `=BITAND(6,3)` | `2` |
| `BITOR(number1,number2)` | `=BITOR(6,3)` | `7` |
| `BITXOR(number1,number2)` | `=BITXOR(6,3)` | `5` |
| `BITLSHIFT(number,bits)` | `=BITLSHIFT(3,2)` | `12` |
| `BITRSHIFT(number,bits)` | `=BITRSHIFT(12,2)` | `3` |
| `ERF(lower,[upper])` | `=ERF(1)` | `0.842700793` |
| `ERFC(x)` | `=ERFC(1)` | `0.157299207` |
| `BESSELI(x,n)` | `=BESSELI(1,0)` | `1.266065878` |
| `BESSELJ(x,n)` | `=BESSELJ(1,0)` | `0.765197687` |
| `BESSELK(x,n)` | `=BESSELK(1,0)` | `0.421024438` |
| `BESSELY(x,n)` | `=BESSELY(1,0)` | `0.088256964` |
| `COMPLEX(real,imaginary,[suffix])` | `=COMPLEX(3,4)` | `3+4i` |
| `IMABS(number)` | `=IMABS("3+4i")` | `5` |
| `IMREAL(number)` | `=IMREAL("3+4i")` | `3` |
| `IMAGINARY(number)` | `=IMAGINARY("3+4i")` | `4` |
| `IMCONJUGATE(number)` | `=IMCONJUGATE("3+4i")` | `3-4i` |
| `IMARGUMENT(number)` | `=IMARGUMENT("1+i")` | `0.785398163` |
| `IMSUM(number,…)` | `=IMSUM("1+i","2+i")` | `3+2i` |
| `IMSUB(number1,number2)` | `=IMSUB("3+4i","1+i")` | `2+3i` |
| `IMPRODUCT(number,…)` | `=IMPRODUCT("1+i","1-i")` | `2` |
| `IMDIV(number1,number2)` | `=IMDIV("2+4i","2")` | `1+2i` |
| `IMPOWER(number,power)` | `=IMPOWER("2",3)` | `8` |
| `IMSQRT(number)` | `=IMSQRT("4")` | `2` |
| `IMEXP(number)` | `=IMEXP("0")` | `1` |
| `IMLN(number)` | `=IMLN("1")` | `0` |
| `IMLOG10(number)` | `=IMLOG10("100")` | `2` |
| `IMLOG2(number)` | `=IMLOG2("8")` | `3` |
| `IMCOS(number)` | `=IMCOS("0")` | `1` |
| `IMSIN(number)` | `=IMSIN("0")` | `0` |
| `IMTAN(number)` | `=IMTAN("0")` | `0` |
| `IMCOSH(number)` | `=IMCOSH("0")` | `1` |
| `IMSINH(number)` | `=IMSINH("0")` | `0` |
| `IMSEC(number)` | `=IMSEC("0")` | `1` |
| `IMSECH(number)` | `=IMSECH("0")` | `1` |
| `IMCOT(number)` | `=IMCOT("1")` | `0.642092616` |
| `IMCSC(number)` | `=IMCSC("1")` | `1.188395106` |
| `IMCSCH(number)` | `=IMCSCH("1")` | `0.850918128` |

## データベース

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `DSUM(database,field,criteria)` | `=DSUM(A1:C4,"B",C1:C2)` | `40` |
| `DAVERAGE(database,field,criteria)` | `=DAVERAGE(A1:C4,"B",C1:C2)` | `20` |
| `DCOUNT(database,field,criteria)` | `=DCOUNT(A1:C4,"B",C1:C2)` | `2` |
| `DCOUNTA(database,field,criteria)` | `=DCOUNTA(A1:C4,"C",C1:C2)` | `2` |
| `DGET(database,field,criteria)` | `=DGET(A1:C4,"B",A1:A2)` | `10` |
| `DMAX(database,field,criteria)` | `=DMAX(A1:C4,"B",C1:C2)` | `30` |
| `DMIN(database,field,criteria)` | `=DMIN(A1:C4,"B",C1:C2)` | `10` |
| `DPRODUCT(database,field,criteria)` | `=DPRODUCT(A1:C4,"B",C1:C2)` | `300` |
| `DSTDEV(database,field,criteria)` | `=DSTDEV(A1:C4,"B",C1:C2)` | `14.14213562` |
| `DSTDEVP(database,field,criteria)` | `=DSTDEVP(A1:C4,"B",C1:C2)` | `10` |
| `DVAR(database,field,criteria)` | `=DVAR(A1:C4,"B",C1:C2)` | `200` |
| `DVARP(database,field,criteria)` | `=DVARP(A1:C4,"B",C1:C2)` | `100` |

## 互換名

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `RANK(number,ref,[order])` | `=RANK(3,A2:A4)` | `1` |
| `STDEV(number,…)` | `=STDEV(A2:A4)` | `1` |
| `STDEVP(number,…)` | `=STDEVP(A2:A4)` | `0.816496581` |
| `VAR(number,…)` | `=VAR(A2:A4)` | `1` |
| `VARP(number,…)` | `=VARP(A2:A4)` | `0.666666667` |
| `MODE(number,…)` | `=MODE(1,1,2)` | `1` |
| `FORECAST(x,y_range,x_range)` | `=FORECAST(4,B2:B4,A2:A4)` | `40` |
| `QUARTILE(array,quart)` | `=QUARTILE(A2:A4,1)` | `1.5` |
| `PERCENTRANK(array,x,[digits])` | `=PERCENTRANK(A2:A4,2)` | `0.5` |
| `PERCENTILE(array,k)` | `=PERCENTILE(A2:A4,0.5)` | `2` |
| `COVAR(a,b)` | `=COVAR(A2:A4,B2:B4)` | `6.666666667` |
| `BETAINV(probability,alpha,beta,[a],[b])` | `=BETAINV(0.5,2,2)` | `0.5` |
| `BINOMDIST(successes,trials,p,cumulative)` | `=BINOMDIST(1,2,0.5,FALSE)` | `0.5` |
| `CRITBINOM(trials,p,alpha)` | `=CRITBINOM(2,0.5,0.6)` | `1` |
| `CHIDIST(x,df)` | `=CHIDIST(2,2)` | `0.367879441` |
| `CHIINV(p,df)` | `=CHIINV(0.5,2)` | `1.386294361` |
| `CHITEST(actual,expected)` | `=CHITEST({2,3;4,5},{2,3;4,5})` | `1` |
| `CONFIDENCE(alpha,stddev,size)` | `=CONFIDENCE(0.05,1,100)` | `0.195996398` |
| `EXPONDIST(x,lambda,cumulative)` | `=EXPONDIST(1,1,TRUE)` | `0.632120559` |
| `FDIST(x,df1,df2)` | `=FDIST(1,5,5)` | `0.5` |
| `FINV(p,df1,df2)` | `=FINV(0.5,5,5)` | `1` |
| `FTEST(a,b)` | `=FTEST(A2:A4,A2:A4)` | `1` |
| `GAMMADIST(x,alpha,beta,cumulative)` | `=GAMMADIST(1,1,1,TRUE)` | `0.632120559` |
| `GAMMAINV(p,alpha,beta)` | `=GAMMAINV(0.5,1,1)` | `0.693147181` |
| `GAMMALN.PRECISE(x)` | `=GAMMALN.PRECISE(3)` | `0.693147181` |
| `LOGINV(p,mean,stddev)` | `=LOGINV(0.5,0,1)` | `1` |
| `NORMDIST(x,mean,stddev,cumulative)` | `=NORMDIST(0,0,1,TRUE)` | `0.5` |
| `NORMINV(p,mean,stddev)` | `=NORMINV(0.5,10,1)` | `10` |
| `NORMSINV(p)` | `=NORMSINV(0.5)` | `0` |
| `POISSON(x,mean,cumulative)` | `=POISSON(0,1,FALSE)` | `0.367879441` |
| `TINV(p,df)` | `=TINV(0.05,10)` | `2.228138852` |
| `TTEST(a,b,tails,type)` | `=TTEST(A2:A4,A2:A4,2,2)` | `1` |
| `WEIBULL(x,alpha,beta,cumulative)` | `=WEIBULL(1,1,1,TRUE)` | `0.632120559` |
| `ZTEST(array,x,[sigma])` | `=ZTEST(A2:A4,2,1)` | `0.5` |
| `ISO.CEILING(number,[significance])` | `=ISO.CEILING(-3.1)` | `-3` |
| `ERFC.PRECISE(x)` | `=ERFC.PRECISE(1)` | `0.157299207` |
| `NORMSDIST(z)` | `=NORMSDIST(0)` | `0.5` |
| `LOGNORMDIST(x,mean,stddev)` | `=LOGNORMDIST(1,0,1)` | `0.5` |
| `ERF.PRECISE(x)` | `=ERF.PRECISE(1)` | `0.842700793` |

## Google スプレッドシートの関数

| 関数と引数 | 入力例 | 結果 |
| --- | --- | --- |
| `ARRAYFORMULA(array_formula)` | `=ARRAYFORMULA(A2:A4*2)` | `2` |
| `ARRAY_CONSTRAIN(array,rows,cols)` | `=ARRAY_CONSTRAIN(A2:B4,2,1)` | `1` |
| `QUERY(data,query,[headers])` | `=QUERY(A2:B4,"select B where A > 1",0)` | `20` |
| `REGEXMATCH(text,pattern)` | `=REGEXMATCH("Cerudew","^C")` | `TRUE` |
| `JOIN(delimiter,value,…)` | `=JOIN("/",C2:C4)` | `Red/Blue/Red` |
| `SPLIT(text,delimiter,[each],[ignore_empty])` | `=SPLIT("A:B",":")` | `A` |
| `SORTN(range,[n],[ties],[column],[ascending])` | `=SORTN(A2:B4,1,0,2,FALSE)` | `3` |
| `COUNTUNIQUE(value,…)` | `=COUNTUNIQUE(C2:C4)` | `2` |
| `FLATTEN(range)` | `=FLATTEN(A2:B4)` | `1` |
| `TO_TEXT(value)` | `=TO_TEXT(123)` | `123` |
| `TO_PURE_NUMBER(value)` | `=TO_PURE_NUMBER("123")` | `123` |
| `ADD(a,b)` | `=ADD(2,3)` | `5` |
| `MINUS(a,b)` | `=MINUS(9,3)` | `6` |
| `MULTIPLY(a,b)` | `=MULTIPLY(4,5)` | `20` |
| `DIVIDE(a,b)` | `=DIVIDE(6,2)` | `3` |
| `UNARY_MINUS(number)` | `=UNARY_MINUS(2)` | `-2` |
| `UNARY_PERCENT(number)` | `=UNARY_PERCENT(50)` | `0.5` |
| `EQ(a,b)` | `=EQ(2,2)` | `TRUE` |
| `NE(a,b)` | `=NE(2,1)` | `TRUE` |
| `GT(a,b)` | `=GT(3,2)` | `TRUE` |
| `GTE(a,b)` | `=GTE(3,3)` | `TRUE` |
| `LT(a,b)` | `=LT(2,3)` | `TRUE` |
| `LTE(a,b)` | `=LTE(2,2)` | `TRUE` |
| `ISBETWEEN(value,lower,upper,[lower_inclusive],[upper_inclusive])` | `=ISBETWEEN(3,1,5)` | `TRUE` |
| `AVERAGE.WEIGHTED(values,weights,…)` | `=AVERAGE.WEIGHTED(B2:B4,A2:A4)` | `23.33333333` |
| `COUNTUNIQUEIFS(range,criteria_range,criterion,…)` | `=COUNTUNIQUEIFS(C2:C4,A2:A4,">1")` | `2` |
| `ISEMAIL(value)` | `=ISEMAIL("a@example.org")` | `TRUE` |
| `ISURL(value)` | `=ISURL("https://example.org")` | `TRUE` |
| `TO_DATE(value)` | `=TO_DATE(45292)` | `2024-01-01` |
| `TO_PERCENT(value)` | `=TO_PERCENT(0.15)` | `15.00%` |
| `TO_DOLLARS(value)` | `=TO_DOLLARS(42)` | `$42.00` |

<!-- Generated by tools/generate-table-functions.mjs from crates/cerudew-sheets/src/functions.txt -->
