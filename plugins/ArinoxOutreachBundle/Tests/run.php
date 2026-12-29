<?php

declare(strict_types=1);

// Plain PHP checks for the rules that do not need Mautic. Run with: php Tests/run.php

use MauticPlugin\ArinoxOutreachBundle\Lead\HunterClient;
use MauticPlugin\ArinoxOutreachBundle\Reply\Classifier;
use MauticPlugin\ArinoxOutreachBundle\Reply\Message;

spl_autoload_register(static function (string $class): void {
    $file = dirname(__DIR__).'/'.str_replace(['MauticPlugin\\ArinoxOutreachBundle\\', '\\'], ['', '/'], $class).'.php';
    if (is_file($file)) {
        require $file;
    }
});

$failed = 0;
$passed = 0;
function check(string $name, callable $test): void
{
    global $failed, $passed;
    try {
        $test();
        ++$passed;
    } catch (\Throwable $e) {
        ++$failed;
        echo "FAIL $name\n     ".$e->getMessage()."\n";
    }
}
function same(mixed $expected, mixed $actual): void
{
    if ($expected !== $actual) {
        throw new \RuntimeException('expected '.var_export($expected, true).', got '.var_export($actual, true));
    }
}
function kind(string $body, array $headers = [], string $subject = 'Re: hello', string $from = 'ravi@acme.example'): string
{
    return Classifier::classify(new Message('<1@x>', $from, $subject, $headers, $body));
}

$footer = "Not relevant? Reply 'stop' and I won't email again.";

check('an ordinary answer is a reply', fn () => same('reply', kind('Sounds interesting, can we talk on Friday?')));
check('a single word stop is an opt-out', fn () => same('opt_out', kind("Stop.\n\nThanks")));
check('please remove me is an opt-out', fn () => same('opt_out', kind('Hi, please remove me from your list.')));
check('stop emailing is an opt-out', fn () => same('opt_out', kind('Kindly stop emailing us')));
check('the mailto unsubscribe subject is an opt-out', fn () => same('opt_out', kind('', [], 'unsubscribe')));
check('stop inside a sentence is not an opt-out', fn () => same('reply', kind('We cannot stop the line before March, ping me then.')));
check('our own footer in a quote is not an opt-out', fn () => same('reply', kind("Yes please.\n\nOn Tue, 29 Dec 2026 at 10:00, A <a@b.example> wrote:\n> $footer")));
check('a wrapped Gmail quote header is cut', fn () => same('reply', kind("Yes please.\n\nOn Tue, 29 Dec 2026 at 10:00, Arinox <emailer@send.example>\nwrote:\n\n$footer\nunsubscribe")));
check('an Outlook quote is cut', fn () => same('reply', kind("Send details.\n\nFrom: Arinox <emailer@send.example>\nSent: Tuesday\nSubject: unsubscribe\n\n$footer")));
check('an auto-submitted message is automatic', fn () => same('auto', kind('I am away', ['auto-submitted' => 'auto-replied'])));
check('an out of office subject is automatic', fn () => same('auto', kind('Back Monday', [], 'Automatic reply: hello')));
check('auto-submitted no is a person', fn () => same('reply', kind('Hi', ['auto-submitted' => 'no'])));
check('bounces are left to Mautic', fn () => same('ignore', kind('failed', [], 'Delivery failure', 'mailer-daemon@mx.example')));
check('newsletters are ignored', fn () => same('ignore', kind('Offers', ['list-id' => '<news.example>'])));
check('free mail domains never count as a company', function () {
    same(null, Classifier::companyDomain('someone@gmail.com'));
    same('acme.example', Classifier::companyDomain('Ravi@ACME.example'));
});

$reply = static fn (array $data, int $status = 200) => static function (string $method, string $url, array $headers, ?string $body) use ($data, $status, &$seen): array {
    return [$status, json_encode($data)];
};

check('company search sends the filters and the key in a header', function () {
    $sent = [];
    $client = new HunterClient(function (string $method, string $url, array $headers, ?string $body) use (&$sent): array {
        $sent = compact('method', 'url', 'headers', 'body');

        return [200, json_encode(['data' => [
            ['domain' => 'acme.example', 'organization' => 'Acme', 'emails_count' => ['personal' => 4]],
            ['domain' => 'not a domain', 'organization' => 'Bad', 'emails_count' => ['personal' => 1]],
        ]])];
    });
    $found = $client->companies('KEY', 'Manufacturing', 'IN', 'Pune');
    same('POST', $sent['method']);
    same('https://api.hunter.io/v2/discover', $sent['url']);
    same(true, in_array('X-API-KEY: KEY', $sent['headers'], true));
    same(false, str_contains($sent['url'], 'KEY'));
    same(['industry' => ['include' => ['Manufacturing']], 'headquarters_location' => ['include' => [['country' => 'IN', 'city' => 'Pune']]]], json_decode($sent['body'], true));
    same([['name' => 'Acme', 'domain' => 'acme.example', 'people' => 4]], $found);
});

$person = static fn (string $email, array $more = []) => array_merge([
    'value' => $email, 'type' => 'personal', 'first_name' => 'A', 'last_name' => 'B', 'position' => 'Manager',
    'seniority' => 'senior', 'decision_maker' => false, 'confidence' => 90,
    'verification' => ['status' => 'valid'], 'sources' => [['uri' => 'https://acme.example/team']],
], $more);

check('only verified, published, personal addresses are kept, decision makers first', function () use ($person) {
    $client = new HunterClient(fn () => [200, json_encode(['data' => ['emails' => [
        $person('staff@acme.example'),
        $person('guess@acme.example', ['sources' => []]),
        $person('unsure@acme.example', ['verification' => ['status' => 'accept_all']]),
        $person('info@acme.example', ['type' => 'generic']),
        $person('boss@acme.example', ['decision_maker' => true, 'seniority' => 'executive']),
        $person('other@acme.example', ['confidence' => 50]),
    ]]])]);
    same(['boss@acme.example', 'staff@acme.example'], array_column($client->people('KEY', 'acme.example', 2), 'email'));
});

check('a search never asks about something that is not a domain', function () {
    $client = new HunterClient(fn () => throw new \LogicException('should not call'));
    try {
        $client->people('KEY', 'http://127.0.0.1/', 2);
    } catch (\InvalidArgumentException) {
        return;
    }
    throw new \RuntimeException('no error');
});

check('Hunter errors are shown in its words', function () {
    $client = new HunterClient(fn () => [429, json_encode(['errors' => [['details' => 'You have reached your usage limit']]])]);
    try {
        $client->companies('KEY', 'Retail', 'IN', null);
    } catch (\RuntimeException $e) {
        same(true, str_contains($e->getMessage(), 'usage limit'));

        return;
    }
    throw new \RuntimeException('no error');
});

echo "$passed passed, $failed failed\n";
exit($failed ? 1 : 0);
