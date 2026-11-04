'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {prepareLiveInput,decorateTurn}=require('../src/services/interviewLiveSession');
const bank=require('../src/services/interviewQuestionBank');
const scope={industry:'software-engineering',level:'fresher',jobTitle:'Backend developer'};

test('a previously skipped topic remains excluded on later substantive turns',()=>{
 const questions=bank.listQuestions({...scope,limit:100}).items,first=questions[0],current=questions[1];
 const result=prepareLiveInput({...scope,action:'reply',currentQuestionId:current.id,askedQuestionIds:questions.slice(1).map(q=>q.id),skippedTopics:[first.topic],message:'Em dùng transaction để các bước ghi cùng thành công hoặc cùng được hoàn tác.'});
 assert.equal(result.error,undefined);assert.equal(result.plan.next,null);assert.deepEqual(result.plan.skippedTopics,[first.topic]);
});

test('an admission records skipped topic while normal answers do not',()=>{
 const first=bank.selectQuestion(scope);
 const unknown=prepareLiveInput({...scope,action:'reply',currentQuestionId:first.id,message:'Câu này em chưa biết trả lời.'});
 assert.equal(unknown.plan.local,true);assert.deepEqual(unknown.plan.skippedTopics,[first.topic]);
 const output=decorateTurn({},unknown.value,unknown.plan);assert.deepEqual(output.skippedTopics,[first.topic]);
 const normal=prepareLiveInput({...scope,action:'reply',currentQuestionId:first.id,message:'GET thường dùng để đọc một biểu diễn của tài nguyên.'});
 assert.equal(normal.plan.local,false);assert.deepEqual(normal.plan.skippedTopics,[]);
});

test('a start resets caller history and skipped topics',()=>{
 const first=bank.selectQuestion(scope);
 const result=prepareLiveInput({...scope,action:'start',skippedTopics:[first.topic],askedQuestionIds:[first.id],history:[{role:'interviewer',message:first.question,questionId:first.id}]});
 assert.equal(result.plan.next.id,first.id);assert.deepEqual(result.plan.skippedTopics,[]);assert.deepEqual(result.plan.askedQuestionIds,[]);
});

test('the full 1000-question ID list fits admission without removing the safety bound',()=>{
 const ids=Array.from({length:1000},(_,i)=>'swe-fresher-synthetic-'+i);
 assert.equal(prepareLiveInput({...scope,action:'start',askedQuestionIds:ids}).error,undefined);
 assert.ok(prepareLiveInput({...scope,action:'start',askedQuestionIds:[...ids,'extra']}).error);
 assert.ok(prepareLiveInput({...scope,action:'start',skippedTopics:Array(1001).fill('topic')}).error);
});

for(const industry of bank.catalog().industries)for(const level of bank.catalog().levels)test('cross-sector complete skip session stays scoped: '+industry.id+'/'+level.id,()=>{
 const scope={industry:industry.id,level:level.id};const total=bank.listQuestions({...scope,limit:100}).total;assert.ok(total>0);
 const start=prepareLiveInput({...scope,action:'start'});assert.equal(start.error,undefined);let turn=decorateTurn({},start.value,start.plan);const seenIds=new Set(),seenTopics=new Set();let attempts=0;
 while(!turn.sessionComplete){
  const question=turn.currentQuestion;assert.ok(question);assert.equal(question.industry,scope.industry);assert.equal(question.level,scope.level);assert.ok(!seenIds.has(question.id));assert.ok(!seenTopics.has(question.topic));seenIds.add(question.id);seenTopics.add(question.topic);
  const prepared=prepareLiveInput({...scope,action:'reply',message:'Em không biết câu này.',currentQuestionId:question.id,askedQuestionIds:turn.askedQuestionIds,skippedTopics:turn.skippedTopics});assert.equal(prepared.error,undefined);assert.equal(prepared.plan.local,true);turn=decorateTurn({},prepared.value,prepared.plan);
  for(const topic of seenTopics)assert.ok(turn.skippedTopics.includes(topic));assert.ok(++attempts<=total,'Must terminate without topic/ID recycling or another-sector fallback');
 }
 assert.equal(turn.currentQuestion,null);assert.equal(turn.industry,scope.industry);assert.equal(turn.level,scope.level);assert.ok(attempts>0);assert.equal(turn.bankStatus,'editorial_draft');
 const foreign=bank.catalog().industries.find(x=>x.id!==scope.industry),foreignQuestion=bank.selectQuestion({industry:foreign.id,level:scope.level});assert.ok(prepareLiveInput({...scope,action:'reply',message:'Câu trả lời giả.',currentQuestionId:foreignQuestion.id}).error,'Foreign-sector current question must be rejected');
 const wrongLevel=bank.catalog().levels.find(x=>x.id!==scope.level),wrongLevelQuestion=bank.selectQuestion({industry:scope.industry,level:wrongLevel.id});assert.ok(prepareLiveInput({...scope,action:'reply',message:'Câu trả lời giả.',currentQuestionId:wrongLevelQuestion.id}).error,'Wrong-level current question must be rejected');
});
