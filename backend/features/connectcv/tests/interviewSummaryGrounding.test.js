const test=require('node:test'),assert=require('node:assert/strict');
const {answeredPairs,groundSummary}=require('../src/services/interviewSummaryGrounding');
const behavioralQuestion=require('../assets/interview-bank/seed.json').records.find(row=>row.answerType==='behavioral');
const history=[{role:'interviewer',questionId:behavioralQuestion.id,message:behavioralQuestion.question},{role:'candidate',message:'I added an index. It changed from 200ms to 120ms.'},{role:'interviewer',message:'Unanswered follow-up?'}];
test('unanswered follow-up is excluded and original answer remains authoritative',()=>{
 const pairs=answeredPairs(history);assert.equal(pairs.length,1);
 const result=groundSummary({overallScore:10,qaBreakdown:[{answerId:'answer-1',question:'Invented question',candidateAnswer:'Used Redis and reached 5ms',score:8,suggestedStarAnswer:{action:'I added an index.',result:'Reached 5ms'}},{answerId:'answer-2',score:10}]},pairs);
 assert.equal(result.qaBreakdown.length,1);assert.equal(result.overallScore,null,'rejected invented result must invalidate the estimate');
 assert.equal(result.qaBreakdown[0].candidateAnswer,history[1].message);
 assert.equal(result.qaBreakdown[0].question,history[0].message);
 assert.equal(result.qaBreakdown[0].suggestedStarAnswer.action,'I added an index.');
 assert.equal(result.qaBreakdown[0].suggestedStarAnswer.result,'');
});
test('missing, duplicated or invalid evaluation scores fail explicitly',()=>{
 const pairs=answeredPairs(history);
 for(const rows of [[],[{answerId:'answer-1',score:12}],[{answerId:'answer-1',score:8},{answerId:'answer-1',score:9}]])assert.throws(()=>groundSummary({qaBreakdown:rows},pairs));
 assert.deepEqual(answeredPairs([{role:'interviewer',message:'Only a question'}]),[]);
});
test('AI feedback cannot report new numerical claims outside the supplied answer',()=>{
 const result=groundSummary({improvements:['The query improved by 30ms'],strengths:['Reached 5ms'],finalAdvice:'Claim 70% improvement',qaBreakdown:[{answerId:'answer-1',score:8,critique:'Reduced by 30ms'}]},answeredPairs(history));
 assert.equal(result.strengths.length,0);
 for(const text of [...result.improvements,result.finalAdvice,result.qaBreakdown[0].critique])assert.doesNotMatch(text,/30|70|5ms/);
});


test('bank knowledge and scenarios never receive STAR, skipped turns have no score or strengths',()=>{
 const records=require('../assets/interview-bank/seed.json').records,q=records.find(x=>x.id==='swe-fresher-001'),scenario=records.find(x=>x.id==='swe-fresher-002');
 const pairs=answeredPairs([{role:'interviewer',message:'Luyện tập. '+q.question},{role:'candidate',message:'Em không biết câu này.'},{role:'interviewer',questionId:scenario.id,message:scenario.question},{role:'candidate',message:'Tôi dùng transaction.'},{role:'interviewer',message:q.question},{role:'candidate',message:'Câu khác đi ạ.'}]);
 const out=groundSummary({qaBreakdown:[]},pairs);assert.equal(out.overallScore,null);assert.deepEqual(out.strengths,[]);assert.equal(pairs[0].answerType,'knowledge');assert.equal(pairs[1].answerType,'scenario');
 for(const row of out.qaBreakdown){assert.equal(row.score,null);assert.equal(row.suggestedStarAnswer,null);assert.deepEqual(row.followUpQuestions,[]);}
 assert.equal(out.qaBreakdown[0].status,'skipped');assert.equal(out.qaBreakdown[2].status,'skipped');assert.ok(out.qaBreakdown[1].referenceAnswer);assert.match(out.summary,/2 lượt bỏ qua/);
});
test('bank question ID cannot assign an unrelated rubric and behavioral answers keep grounded STAR',()=>{
 const {needsModel}=require('../src/services/interviewSummaryGrounding');const records=require('../assets/interview-bank/seed.json').records,q=records.find(x=>x.answerType==='behavioral');
 const forged=answeredPairs([{role:'interviewer',questionId:'swe-fresher-001',message:'Describe a real conflict.'},{role:'candidate',message:'I listened.'}]);assert.equal(forged[0].answerType,undefined);
 const pairs=answeredPairs([{role:'interviewer',questionId:q.id,message:q.question},{role:'candidate',message:'Tôi đã trao đổi với nhóm.'}]);assert.equal(needsModel(pairs[0]),true);assert.equal(needsModel({...pairs[0],skipped:true}),false);
 const out=groundSummary({qaBreakdown:[{answerId:'answer-1',score:4,suggestedStarAnswer:{action:'Tôi đã trao đổi với nhóm.'}}]},pairs);assert.ok(out.qaBreakdown[0].suggestedStarAnswer);
});

// Free-form/community questions have no trusted bank type: never infer behavioral.
test('unclassified knowledge or forged category cannot enter STAR scoring',()=>{
 const {needsModel}=require('../src/services/interviewSummaryGrounding');
 const pairs=answeredPairs([{role:'interviewer',message:'What is an HTTP cache?',answerType:'behavioral'},{role:'candidate',message:'It stores reusable responses.'}]);
 assert.equal(needsModel(pairs[0]),false);
 const out=groundSummary({qaBreakdown:[{answerId:'answer-1',score:10,suggestedStarAnswer:{action:'It stores reusable responses.'}}]},pairs);
 const row=out.qaBreakdown[0];assert.equal(row.status,'unclassified');assert.equal(row.score,null);assert.equal(row.suggestedStarAnswer,null);assert.deepEqual(row.strengths,[]);assert.deepEqual(row.followUpQuestions,[]);assert.equal(row.candidateAnswer,'It stores reusable responses.');assert.equal(row.referenceAnswer,undefined);
});
