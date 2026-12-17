export interface ManEntry {
  name: string;
  section: string;
  summary: string;
  synopsis: string[];
  description: string[];
  options?: Array<{ flag: string; desc: string }>;
  examples?: string[];
  seeAlso?: string;
  aliases?: string[];
}

const SECTION_LABELS: Record<string, string> = {
  '1': 'User Commands',
  '5': 'File Formats and Conventions',
  '8': 'System Administration Commands',
};

export const MAN_ENTRIES: ManEntry[] = [
  {
    name: 'man',
    section: '1',
    summary: 'an interface to the system reference manuals',
    synopsis: [
      'man [OPTION...] [SECTION] PAGE...',
      'man -k KEYWORD',
      'man -f PAGE...',
      'man -l FILE',
    ],
    description: [
      'man is the system manual pager. Each page argument given to man is normally the name of a program, utility or function.',
      'A section, if provided, will direct man to look only in that section of the manual. The default action is to search in all available sections following a pre-defined order (1, 8, 5).',
    ],
    options: [
      { flag: '-a, --all', desc: 'Display all manual pages matching PAGE across sections.' },
      { flag: '-f, --whatis', desc: 'Equivalent to whatis. Display a short one-line description.' },
      { flag: '-k, --apropos', desc: 'Equivalent to apropos. Search short descriptions and page names for KEYWORD.' },
      { flag: '-l, --local-file', desc: 'Interpret PAGE arguments as local filesystem paths to display.' },
      { flag: '-P, --pager=PAGER', desc: 'Specify which output pager to use (e.g. -P cat to print to stdout).' },
      { flag: '-w, --where, --path', desc: 'Do not actually display the manual page, but print its virtual file path.' },
      { flag: '-h, --help', desc: 'Print a help message and exit.' },
    ],
    examples: [
      'man ls',
      'man 5 crontab',
      'man -k ssh',
      'man -f find',
      'man -P cat grep | grep -i ignore',
    ],
    seeAlso: 'whatis(1), apropos(1), less(1), more(1), help(1)',
  },
  {
    name: 'whatis',
    section: '1',
    summary: 'display one-line manual page descriptions',
    synopsis: ['whatis NAME...'],
    description: [
      'Each manual page has a short description available within it. whatis searches the manual page names and displays the manual page descriptions of any NAME matched.',
    ],
    examples: ['whatis ls', 'whatis ssh find grep'],
    seeAlso: 'man(1), apropos(1)',
  },
  {
    name: 'apropos',
    section: '1',
    summary: 'search the manual page names and descriptions',
    synopsis: ['apropos KEYWORD...'],
    description: [
      'apropos searches a set of database files containing short descriptions of system commands for keywords and displays the result on the standard output.',
    ],
    examples: ['apropos network', 'apropos compress'],
    seeAlso: 'man(1), whatis(1)',
  },
  {
    name: 'help',
    section: '1',
    summary: 'display summary of built-in RelayShell commands',
    synopsis: ['help'],
    description: [
      'Prints an overview of built-in shell commands, SSH helpers, editors, and installable applications available in this browser runtime.',
    ],
    seeAlso: 'man(1), bash(1)',
  },
  {
    name: 'ls',
    section: '1',
    aliases: ['ll', 'ls-al'],
    summary: 'list directory contents',
    synopsis: ['ls [OPTION]... [FILE]...'],
    description: [
      'List information about the FILEs (the current directory by default). Entries are sorted alphabetically.',
    ],
    options: [
      { flag: '-a, -A', desc: 'Do not ignore entries starting with .' },
      { flag: '-l', desc: 'Use a long listing format showing permissions, owner, group, size, and mtime.' },
      { flag: '-h', desc: 'With -l, print human-readable sizes (e.g., 1K 234M).' },
      { flag: '-S, -t, -r', desc: 'Accepted sorting modifiers.' },
    ],
    examples: ['ls -la', 'ls -lh /etc', 'll'],
    seeAlso: 'cd(1), find(1), tree(1), du(1)',
  },
  {
    name: 'cd',
    section: '1',
    summary: 'change the shell working directory',
    synopsis: ['cd [DIR]'],
    description: [
      'Change the current directory to DIR. The default DIR is the value of the HOME shell variable (~). Use "cd -" to return to OLDPWD.',
    ],
    examples: ['cd /var/log', 'cd ..', 'cd -'],
    seeAlso: 'pwd(1), ls(1)',
  },
  {
    name: 'pwd',
    section: '1',
    summary: 'print name of current/working directory',
    synopsis: ['pwd'],
    description: ['Print the full filename of the current working directory.'],
    seeAlso: 'cd(1)',
  },
  {
    name: 'cat',
    section: '1',
    summary: 'concatenate files and print on the standard output',
    synopsis: ['cat [OPTION]... [FILE]...'],
    description: [
      'Concatenate FILE(s) to standard output. With no FILE, reads standard input.',
      'Use "--" before filenames that begin with a dash (for example: cat -- -).',
    ],
    examples: ['cat readme.txt', 'cat -- -', 'cat "./spaces in this filename"'],
    seeAlso: 'more(1), less(1), head(1), tail(1)',
  },
  {
    name: 'more',
    section: '1',
    summary: 'file perusal filter for crt viewing',
    synopsis: ['more FILE'],
    description: [
      'more is a filter for paging through text one screenful at a time.',
      'Press Space/PageDown/j/ArrowDown to scroll down, b/PageUp/k/ArrowUp to scroll up, v to switch to vi mode, : for ex commands (:!sh, :e FILE), and q to quit.',
    ],
    seeAlso: 'less(1), vi(1), cat(1)',
  },
  {
    name: 'less',
    section: '1',
    summary: 'opposite of more',
    synopsis: ['less [FILE]'],
    description: [
      'less is a program similar to more, but which allows backward movement in the file as well as forward movement and fast pattern searching.',
      'Supports reading files or piped standard input.',
    ],
    options: [
      { flag: 'Space / PageDown / f', desc: 'Scroll forward one window.' },
      { flag: 'b / PageUp', desc: 'Scroll backward one window.' },
      { flag: 'j / ArrowDown / k / ArrowUp', desc: 'Scroll forward or backward one line.' },
      { flag: 'g / G', desc: 'Go to first line / last line of the buffer.' },
      { flag: '/PATTERN, n, N', desc: 'Search forward for PATTERN and jump to next/previous match.' },
      { flag: 'q / Esc', desc: 'Exit the pager and return to the shell.' },
    ],
    examples: ['less /etc/passwd', 'find / -name "*.txt" | less'],
    seeAlso: 'more(1), man(1), cat(1)',
  },
  {
    name: 'head',
    section: '1',
    summary: 'output the first part of files',
    synopsis: ['head [OPTION]... [FILE]...'],
    description: ['Print the first 10 lines of each FILE to standard output. With no FILE, read standard input.'],
    options: [{ flag: '-n K, -K', desc: 'Print the first K lines instead of the first 10.' }],
    examples: ['head -n 20 data.txt', 'ls -la | head -5'],
    seeAlso: 'tail(1), cat(1)',
  },
  {
    name: 'tail',
    section: '1',
    summary: 'output the last part of files',
    synopsis: ['tail [OPTION]... [FILE]...'],
    description: ['Print the last 10 lines of each FILE to standard output. With no FILE, read standard input.'],
    options: [{ flag: '-n K, -K', desc: 'Output the last K lines instead of the last 10.' }],
    examples: ['tail -n 15 app.log'],
    seeAlso: 'head(1), cat(1)',
  },
  {
    name: 'wc',
    section: '1',
    summary: 'print newline, word, and byte counts for each file',
    synopsis: ['wc [OPTION]... [FILE]...'],
    description: ['Print newline, word, and byte counts for each FILE, or from standard input if no FILE is given.'],
    options: [{ flag: '-l', desc: 'Print the newline counts only.' }],
    examples: ['wc -l data.txt', 'ls | wc -l'],
    seeAlso: 'cat(1), sort(1), uniq(1)',
  },
  {
    name: 'cut',
    section: '1',
    summary: 'remove sections from each line of files',
    synopsis: ['cut -d DELIM -f FIELD'],
    description: ['Print selected parts of lines from standard input, splitting each line by DELIM and extracting FIELD (1-indexed).'],
    options: [
      { flag: '-d DELIM', desc: 'Use DELIM instead of TAB for field delimiter.' },
      { flag: '-f N', desc: 'Select only field number N.' },
    ],
    examples: ['cat /etc/passwd | cut -d : -f 1'],
    seeAlso: 'grep(1), tr(1)',
  },
  {
    name: 'sort',
    section: '1',
    summary: 'sort lines of text files',
    synopsis: ['sort [OPTION]... [FILE]...'],
    description: ['Write sorted concatenation of all FILE(s) or standard input to standard output.'],
    options: [
      { flag: '-r', desc: 'Reverse the result of comparisons.' },
      { flag: '-u', desc: 'Output only the first of an equal run (unique lines).' },
      { flag: '-n', desc: 'Compare according to string numerical value.' },
    ],
    examples: ['sort data.txt | uniq -u', 'sort -nr numbers.txt'],
    seeAlso: 'uniq(1), grep(1)',
  },
  {
    name: 'uniq',
    section: '1',
    summary: 'report or omit repeated lines',
    synopsis: ['uniq [OPTION]... [INPUT]...'],
    description: ['Filter adjacent matching lines from INPUT (or standard input), writing to standard output. Usually paired with sort.'],
    options: [
      { flag: '-u', desc: 'Only print unique lines (lines that appear once).' },
      { flag: '-d', desc: 'Only print duplicate lines.' },
      { flag: '-c', desc: 'Prefix lines by the number of occurrences.' },
      { flag: '-i', desc: 'Ignore differences in case when comparing.' },
    ],
    examples: ['sort data.txt | uniq -u', 'sort data.txt | uniq -c'],
    seeAlso: 'sort(1), grep(1)',
  },
  {
    name: 'grep',
    section: '1',
    summary: 'print lines that match patterns',
    synopsis: ['grep [OPTION...] PATTERN [FILE...]'],
    description: ['grep searches for PATTERN in each FILE or standard input and prints matching lines with highlighted matches.'],
    options: [
      { flag: '-i', desc: 'Ignore case distinctions in patterns and input data.' },
      { flag: '-v', desc: 'Invert the sense of matching, to select non-matching lines.' },
      { flag: '-c', desc: 'Suppress normal output; instead print a count of matching lines.' },
      { flag: '-n', desc: 'Prefix each line of output with the 1-based line number.' },
    ],
    examples: ['grep millionth data.txt', 'strings data.txt | grep ===', 'grep -in error app.log'],
    seeAlso: 'find(1), strings(1), sort(1)',
  },
  {
    name: 'tr',
    section: '1',
    summary: 'translate or delete characters',
    synopsis: ['tr [OPTION]... SET1 [SET2]'],
    description: ['Translate, squeeze, and/or delete characters from standard input, writing to standard output.'],
    options: [{ flag: '-d', desc: 'Delete characters in SET1, do not translate.' }],
    examples: [
      "cat data.txt | tr 'A-Za-z' 'N-ZA-Mn-za-m'",
      "echo 'hello 123' | tr -d '0-9'",
    ],
    seeAlso: 'cat(1), cut(1)',
  },
  {
    name: 'strings',
    section: '1',
    summary: 'print the sequences of printable characters in files',
    synopsis: ['strings [-n min-len] [FILE...]'],
    description: [
      'For each file given, strings prints the printable character sequences that are at least 4 characters long (or the number given with -n). Useful for inspecting binary files.',
    ],
    options: [{ flag: '-n NUM', desc: 'Specify the minimum string length (default 4).' }],
    examples: ['strings data.txt', 'strings -n 8 binary.bin | grep ==='],
    seeAlso: 'file(1), xxd(1), grep(1)',
  },
  {
    name: 'base64',
    section: '1',
    summary: 'base64 encode/decode data and print to standard output',
    synopsis: ['base64 [OPTION]... [FILE]...'],
    description: ['Base64 encode or decode FILE, or standard input, to standard output.'],
    options: [{ flag: '-d, --decode', desc: 'Decode data.' }],
    examples: ['base64 -d data.txt', 'echo "aGVsbG8=" | base64 -d'],
    seeAlso: 'xxd(1), tr(1)',
  },
  {
    name: 'xxd',
    section: '1',
    summary: 'make a hex dump or do the reverse',
    synopsis: ['xxd [-r] INFILE [OUTFILE]'],
    description: ['xxd creates a hex dump of a given file, or converts a hex dump back to its original binary/text form with -r.'],
    options: [{ flag: '-r', desc: 'Reverse operation: convert (or patch) hexdump into binary.' }],
    examples: ['xxd data.txt', 'xxd -r data.txt data.bin'],
    seeAlso: 'strings(1), file(1), gzip(1)',
  },
  {
    name: 'file',
    section: '1',
    summary: 'determine file type',
    synopsis: ['file [-b] [-i] FILE...'],
    description: ['Inspects magic bytes, archive signatures, and encoding of each FILE to classify its type (ASCII text, gzip, bzip2, POSIX tar, directory, symlink).'],
    options: [
      { flag: '-b', desc: 'Do not prepend filenames to output lines (brief mode).' },
      { flag: '-i', desc: 'Accepted MIME flag modifier.' },
    ],
    examples: ['file ./*', 'file -b mystery.bin'],
    seeAlso: 'ls(1), strings(1), xxd(1)',
  },
  {
    name: 'du',
    section: '1',
    summary: 'estimate file space usage',
    synopsis: ['du [OPTION]... [FILE]...'],
    description: ['Summarize device usage of the set of FILEs, recursively for directories.'],
    options: [
      { flag: '-h', desc: 'Print sizes in human readable format (e.g., 1K 234M).' },
      { flag: '-s', desc: 'Display only a total for each argument.' },
      { flag: '-b', desc: 'Print apparent size in bytes.' },
    ],
    examples: ['du -b inhere/*', 'du -sh .'],
    seeAlso: 'ls(1), find(1)',
  },
  {
    name: 'find',
    section: '1',
    summary: 'search for files in a directory hierarchy',
    synopsis: ['find [STARTING-POINT] [EXPRESSION]'],
    description: [
      'find searches the directory tree rooted at each given starting-point by evaluating the given expression from left to right.',
    ],
    options: [
      { flag: '-type f|d', desc: 'File is of type regular file (f) or directory (d).' },
      { flag: '-name PATTERN', desc: 'Base of file name matches shell wildcard PATTERN (*, ?).' },
      { flag: '-size [+-]N[cbkMG]', desc: 'File uses N units of space (c=bytes, k=KiB, M=MiB, b=512-byte blocks).' },
      { flag: '-user UNAME', desc: 'File is owned by user UNAME.' },
      { flag: '-group GNAME', desc: 'File belongs to group GNAME.' },
      { flag: '-executable / ! -executable', desc: 'Matches files which are executable (or not executable).' },
      { flag: '-readable', desc: 'Matches files readable by the current user.' },
    ],
    examples: [
      'find inhere -type f -size 1033c ! -executable',
      'find / -user bandit7 -group bandit6 -size 33c 2>/dev/null',
    ],
    seeAlso: 'ls(1), grep(1), file(1)',
  },
  {
    name: 'tree',
    section: '1',
    summary: 'list contents of directories in a tree-like format',
    synopsis: ['tree [DIRECTORY]'],
    description: ['tree is a recursive directory listing program that produces a depth-indented listing of files.'],
    examples: ['tree', 'tree /etc'],
    seeAlso: 'ls(1), find(1)',
  },
  {
    name: 'mkdir',
    section: '1',
    summary: 'make directories',
    synopsis: ['mkdir [-p] DIRECTORY...'],
    description: ['Create the DIRECTORY(ies), if they do not already exist.'],
    options: [{ flag: '-p', desc: 'No error if existing, make parent directories as needed.' }],
    examples: ['mkdir -p /tmp/work/src'],
    seeAlso: 'rmdir(1), rm(1), touch(1)',
  },
  {
    name: 'rmdir',
    section: '1',
    summary: 'remove empty directories',
    synopsis: ['rmdir DIRECTORY...'],
    description: ['Remove the DIRECTORY(ies), if they are empty.'],
    seeAlso: 'rm(1), mkdir(1)',
  },
  {
    name: 'touch',
    section: '1',
    summary: 'change file timestamps or create empty files',
    synopsis: ['touch FILE...'],
    description: ['Update the modification timestamp of each FILE to the current time. A FILE argument that does not exist is created empty.'],
    examples: ['touch notes.md'],
    seeAlso: 'mkdir(1), rm(1)',
  },
  {
    name: 'rm',
    section: '1',
    summary: 'remove files or directories',
    synopsis: ['rm [OPTION]... FILE...'],
    description: ['rm removes each specified file. By default, it does not remove directories.'],
    options: [
      { flag: '-r', desc: 'Remove directories and their contents recursively.' },
      { flag: '-f', desc: 'Ignore nonexistent files and arguments, never prompt.' },
    ],
    examples: ['rm temp.txt', 'rm -rf build/'],
    seeAlso: 'rmdir(1), mv(1)',
  },
  {
    name: 'cp',
    section: '1',
    summary: 'copy files and directories',
    synopsis: ['cp SOURCE DEST'],
    description: ['Copy SOURCE to DEST, or into DEST if DEST is a directory.'],
    examples: ['cp data.txt /tmp/copy.txt'],
    seeAlso: 'mv(1), scp(1)',
  },
  {
    name: 'mv',
    section: '1',
    summary: 'move (rename) files',
    synopsis: ['mv SOURCE DEST'],
    description: ['Rename SOURCE to DEST, or move SOURCE to directory DEST.'],
    examples: ['mv old.txt new.txt', 'mv script.sh /tmp/'],
    seeAlso: 'cp(1), rm(1)',
  },
  {
    name: 'ln',
    section: '1',
    summary: 'make links between files',
    synopsis: ['ln -s TARGET LINK_NAME'],
    description: ['Create a symbolic link named LINK_NAME pointing to TARGET.'],
    options: [{ flag: '-s', desc: 'Make symbolic links instead of hard links.' }],
    examples: ['ln -s /usr/bin/opencode oc'],
    seeAlso: 'ls(1), file(1)',
  },
  {
    name: 'chmod',
    section: '1',
    summary: 'change file mode bits',
    synopsis: ['chmod MODE FILE...'],
    description: ['Changes the file mode bits of each given FILE according to MODE, which can be octal (e.g. 0755, 600) or symbolic (+x, u+x, a+x, -x, a+rx).'],
    examples: ['chmod +x script.sh', 'chmod 600 ~/.ssh/id_ed25519'],
    seeAlso: 'ls(1)',
  },
  {
    name: 'diff',
    section: '1',
    summary: 'compare files line by line',
    synopsis: ['diff FILE1 FILE2'],
    description: ['Compare FILE1 and FILE2 line by line and output differing lines.'],
    examples: ['diff passwords.old passwords.new'],
    seeAlso: 'cat(1), grep(1)',
  },
  {
    name: 'gzip',
    section: '1',
    aliases: ['zcat'],
    summary: 'compress or expand files',
    synopsis: ['gzip -d FILE.gz', 'zcat FILE.gz'],
    description: ['Reduces or restores gzip compressed files. Use gzip -d to decompress in place, or zcat to print uncompressed contents to stdout.'],
    options: [{ flag: '-d', desc: 'Decompress.' }],
    examples: ['mv data.bin data.gz && gzip -d data.gz', 'zcat data.gz'],
    seeAlso: 'bzip2(1), tar(1), file(1)',
  },
  {
    name: 'bzip2',
    section: '1',
    summary: 'a block-sorting file compressor',
    synopsis: ['bzip2 -d FILE.bz2'],
    description: ['Decompresses files compressed with bzip2 when invoked with -d.'],
    options: [{ flag: '-d', desc: 'Force decompression.' }],
    examples: ['bzip2 -d archive.bz2'],
    seeAlso: 'gzip(1), tar(1), file(1)',
  },
  {
    name: 'tar',
    section: '1',
    summary: 'an archiving utility',
    synopsis: ['tar -[x|t][v]f ARCHIVE'],
    description: ['Extracts or lists files stored in a POSIX ustar tar archive.'],
    options: [
      { flag: '-x', desc: 'Extract files from an archive.' },
      { flag: '-t', desc: 'List the contents of an archive.' },
      { flag: '-v', desc: 'Verbosely list files processed.' },
      { flag: '-f ARCHIVE', desc: 'Use archive file ARCHIVE.' },
    ],
    examples: ['tar -tf data.tar', 'tar -xvf data.tar'],
    seeAlso: 'gzip(1), bzip2(1), file(1)',
  },
  {
    name: 'md5sum',
    section: '1',
    summary: 'compute and check MD5 message digest',
    synopsis: ['md5sum'],
    description: ['Print 128-bit MD5 checksum of standard input.'],
    examples: ['echo -n "hello" | md5sum'],
    seeAlso: 'openssl(1)',
  },
  {
    name: 'ssh',
    section: '1',
    summary: 'OpenSSH remote login client',
    synopsis: ['ssh [-i identity_file] [-l login_name] [-p port] [user@]hostname [command]'],
    description: [
      'ssh connects and logs into the specified hostname (with optional user name). It verifies host fingerprints in ~/.ssh/known_hosts, reads aliases from ~/.ssh/config, and supports public-key or password authentication.',
      'In this terminal, you can connect to preconfigured hosts (like bandit.labs.overthewire.org on port 2220) or any hostname/IP dynamically.',
    ],
    options: [
      { flag: '-i identity_file', desc: 'Selects a file from which the identity (private key) is read.' },
      { flag: '-l login_name', desc: 'Specifies the user to log in as on the remote machine.' },
      { flag: '-p port', desc: 'Port to connect to on the remote host (default 22).' },
      { flag: '-o option', desc: 'Accepted SSH configuration option.' },
    ],
    examples: [
      'ssh bandit0@bandit.labs.overthewire.org -p 2220',
      'ssh -i sshkey.private bandit14@localhost -p 2220',
      'ssh dev@myserver.example.com',
    ],
    seeAlso: 'scp(1), ssh-keygen(1), ssh-copy-id(1)',
  },
  {
    name: 'ssh-keygen',
    section: '1',
    summary: 'OpenSSH authentication key utility',
    synopsis: ['ssh-keygen'],
    description: ['Generates an Ed25519 public/private authentication key pair saved in ~/.ssh/id_ed25519 and ~/.ssh/id_ed25519.pub.'],
    seeAlso: 'ssh(1), ssh-copy-id(1)',
  },
  {
    name: 'ssh-copy-id',
    section: '1',
    summary: 'use locally available keys to authorise logins on a remote machine',
    synopsis: ['ssh-copy-id [user@]hostname'],
    description: ['Appends your local ~/.ssh/id_ed25519.pub public key into the remote user ~/.ssh/authorized_keys file so passwordless login succeeds.'],
    seeAlso: 'ssh(1), ssh-keygen(1)',
  },
  {
    name: 'scp',
    section: '1',
    summary: 'OpenSSH secure file copy',
    synopsis: ['scp [-P port] [-i identity_file] SOURCE TARGET'],
    description: ['Copies files between hosts on a network using virtual SSH transport. Supports uploading local files and downloading remote files.'],
    examples: ['scp notes.txt user@server:~/notes.txt', 'scp user@server:~/secret.txt .'],
    seeAlso: 'ssh(1), cp(1)',
  },
  {
    name: 'ping',
    section: '8',
    summary: 'send ICMP ECHO_REQUEST to network hosts',
    synopsis: ['ping DESTINATION'],
    description: ['Checks reachability and latency to a local or remote host.'],
    examples: ['ping bandit.labs.overthewire.org', 'ping 10.0.0.42'],
    seeAlso: 'ssh(1), nmap(1)',
  },
  {
    name: 'nc',
    section: '1',
    aliases: ['ncat', 'telnet'],
    summary: 'arbitrary TCP and UDP connections and listens',
    synopsis: ['nc [-l -p PORT] [HOST PORT]'],
    description: [
      'The nc (or netcat) utility is used for just about anything under the sun involving TCP or UDP. It can open TCP connections, listen on ports, and pipe stdin to network sockets.',
    ],
    options: [
      { flag: '-l', desc: 'Listen for an incoming connection rather than initiating one.' },
      { flag: '-p PORT', desc: 'Specify the source or listening port.' },
    ],
    examples: ['echo "$PASS" | nc localhost 30000', 'nc -l -p 4444'],
    seeAlso: 'openssl(1), nmap(1), ssh(1)',
  },
  {
    name: 'nmap',
    section: '1',
    summary: 'Network exploration tool and security / port scanner',
    synopsis: ['nmap [-p PORT_RANGE] TARGET'],
    description: ['Discovers open TCP ports and running services on target hosts.'],
    options: [{ flag: '-p RANGE', desc: 'Only scan specified ports (e.g. -p 31000-32000).' }],
    examples: ['nmap -p 31000-32000 localhost'],
    seeAlso: 'nc(1), openssl(1)',
  },
  {
    name: 'openssl',
    section: '1',
    summary: 'OpenSSL command line tool',
    synopsis: ['openssl s_client -connect HOST:PORT'],
    description: ['Implements SSL/TLS client connections via s_client to communicate with TLS-wrapped network daemons.'],
    examples: ['echo "$PASS" | openssl s_client -connect localhost:30001'],
    seeAlso: 'nc(1), nmap(1)',
  },
  {
    name: 'curl',
    section: '1',
    summary: 'transfer a URL',
    synopsis: ['curl [OPTION...] URL'],
    description: ['curl is a tool for transferring data from or to a server. Commonly used with "| bash" to run installer scripts like https://opencode.ai/install.'],
    examples: ['curl -fsSL https://opencode.ai/install | bash'],
    seeAlso: 'bash(1)',
  },
  {
    name: 'git',
    section: '1',
    summary: 'the stupid content tracker',
    synopsis: ['git COMMAND [ARGS]'],
    description: [
      'Git is a fast, scalable, distributed revision control system. Supports clone, status, log, show, diff, branch, checkout, tag, add, commit, and push.',
    ],
    examples: [
      'git clone ssh://bandit27-git@localhost:2220/home/bandit27-git/repo',
      'git log -p',
      'git branch -a',
      'git add -f key.txt && git commit -m "add key" && git push',
    ],
    seeAlso: 'ssh(1)',
  },
  {
    name: 'vi',
    section: '1',
    aliases: ['vim'],
    summary: 'Vi IMproved, a programmer text editor',
    synopsis: ['vi [FILE]', 'vim [FILE]'],
    description: [
      'Modal text editor. Starts in NORMAL mode.',
      'Press i to enter INSERT mode, Esc to return to NORMAL mode, and : to enter ex command mode (:w, :q, :wq, :e FILE, :set shell=/bin/sh, :shell, :!cmd).',
    ],
    seeAlso: 'nano(1), more(1)',
  },
  {
    name: 'nano',
    section: '1',
    aliases: ['edit'],
    summary: 'simple terminal text editor',
    synopsis: ['nano [FILE]'],
    description: ['Modeless text editor. Type directly to edit, press Ctrl+S to save and quit, or Esc to discard and exit.'],
    seeAlso: 'vi(1), cat(1)',
  },
  {
    name: 'zsh',
    section: '1',
    summary: 'the Z shell',
    synopsis: ['zsh [OPTION...] [SCRIPT]', 'zsh -c COMMAND'],
    description: [
      'zsh is a UNIX command interpreter (shell) usable as an interactive login shell and as a shell script command processor.',
      'Supports AUTO_CD (typing a directory path changes into it), aliases (~/.zshrc), && / || logical chaining, here-strings (<<<), input redirection (<), command substitution $(...), readline shortcuts (Ctrl+R search, Ctrl+U/K/W/A/E), and tab completion.',
    ],
    options: [
      { flag: '-c STRING', desc: 'Execute commands from STRING.' },
      { flag: '--version', desc: 'Print the zsh version string and exit.' },
    ],
    seeAlso: 'bash(1), alias(1), type(1), source(1)',
  },
  {
    name: 'alias',
    section: '1',
    aliases: ['unalias'],
    summary: 'define or display aliases',
    synopsis: ['alias [NAME[=VALUE] ...]', 'unalias NAME...'],
    description: ['Without arguments, prints all active shell aliases. With NAME=VALUE, defines an alias in the current zsh frame.'],
    examples: ['alias', "alias gs='git status'", 'unalias gs'],
    seeAlso: 'zsh(1), type(1)',
  },
  {
    name: 'type',
    section: '1',
    aliases: ['whence', 'command'],
    summary: 'describe how a command name would be interpreted by zsh',
    synopsis: ['type NAME...', 'whence NAME...', 'command [-v] COMMAND [ARGS]'],
    description: ['Displays whether NAME is an alias, shell builtin, or executable binary. Use "command <cmd>" to bypass aliases.'],
    seeAlso: 'which(1), alias(1), zsh(1)',
  },
  {
    name: 'source',
    section: '1',
    summary: 'read and execute commands from a file in the current shell',
    synopsis: ['source FILE', '. FILE'],
    description: ['Reads and executes shell commands from FILE (for example ~/.zshrc) in the current zsh environment so exports and aliases take effect immediately.'],
    examples: ['source ~/.zshrc'],
    seeAlso: 'zsh(1), alias(1), export(1)',
  },
  {
    name: 'date',
    section: '1',
    summary: 'print or format the system date and time',
    synopsis: ['date [+FORMAT]'],
    description: ['Displays the current local date and time, optionally formatted using %Y, %m, %d, %H, %M, %S, %F, %T, or %s.'],
    examples: ['date', 'date +%Y-%m-%d'],
    seeAlso: 'cal(1), uptime(1)',
  },
  {
    name: 'cal',
    section: '1',
    summary: 'display a calendar',
    synopsis: ['cal'],
    description: ['Displays a formatted calendar for the current month.'],
    seeAlso: 'date(1)',
  },
  {
    name: 'ps',
    section: '1',
    summary: 'report a snapshot of the current processes',
    synopsis: ['ps [aux]'],
    description: ['Displays active processes in the current virtual host session, including zsh and active daemons.'],
    seeAlso: 'uptime(1), free(1)',
  },
  {
    name: 'df',
    section: '1',
    summary: 'report file system space usage',
    synopsis: ['df [-h]'],
    description: ['Displays virtual filesystem mount points and available space.'],
    seeAlso: 'du(1), free(1)',
  },
  {
    name: 'free',
    section: '1',
    summary: 'display amount of free and used memory in the system',
    synopsis: ['free [-h]'],
    description: ['Displays total, used, and free memory statistics for the virtual workstation/host.'],
    seeAlso: 'df(1), ps(1)',
  },
  {
    name: 'stat',
    section: '1',
    summary: 'display file or file system status',
    synopsis: ['stat FILE...'],
    description: ['Displays size, type, permissions (octal and symbolic), owner, group, and modification timestamp of FILE.'],
    seeAlso: 'ls(1), file(1)',
  },
  {
    name: 'tee',
    section: '1',
    summary: 'read from standard input and write to standard output and files',
    synopsis: ['tee [-a] FILE...'],
    description: ['Copies standard input to each FILE, and also to standard output. Use -a to append instead of overwriting.'],
    seeAlso: 'cat(1)',
  },
  {
    name: 'sed',
    section: '1',
    summary: 'stream editor for filtering and transforming text',
    synopsis: ['sed [-n] [-i] SCRIPT [FILE...]'],
    description: ['Applies text transformations such as s/old/new/g, line deletion (Nd), or line printing (-n Np) to files or standard input.'],
    examples: ["echo 'hello world' | sed 's/world/zsh/'", "sed -n '1,5p' data.txt"],
    seeAlso: 'awk(1), grep(1), tr(1)',
  },
  {
    name: 'awk',
    section: '1',
    summary: 'pattern scanning and processing language',
    synopsis: ['awk [-F fs] PROGRAM [FILE...]'],
    description: ['Splits input lines into fields ($1, $2, ..., $0) and executes print actions cleanly over files or stdin.'],
    examples: ["awk -F: '{print $1}' /etc/passwd"],
    seeAlso: 'cut(1), sed(1), grep(1)',
  },
  {
    name: 'xargs',
    section: '1',
    summary: 'build and execute command lines from standard input',
    synopsis: ['xargs [COMMAND [INITIAL-ARGS]]'],
    description: ['Reads whitespace-delimited items from standard input and executes COMMAND with those items appended as arguments.'],
    examples: ['find . -name "*.txt" | xargs wc -l'],
    seeAlso: 'find(1)',
  },
  {
    name: 'printf',
    section: '1',
    summary: 'format and print data',
    synopsis: ['printf FORMAT [ARGUMENT...]'],
    description: ['Formats and prints ARGUMENTs under control of FORMAT (%s, %d, \\n, \\t).'],
    seeAlso: 'echo(1)',
  },
  {
    name: 'test',
    section: '1',
    aliases: ['['],
    summary: 'check file types and compare values',
    synopsis: ['test EXPRESSION', '[ EXPRESSION ]'],
    description: ['Evaluates file conditions (-e, -f, -d, -x, -s), string tests (-z, -n, =, !=), and integer comparisons (-eq, -ne, -lt, -gt).'],
    examples: ['test -f ~/.zshrc && echo found', '[ -d projects ] && cd projects'],
    seeAlso: 'zsh(1)',
  },
  {
    name: 'basename',
    section: '1',
    aliases: ['dirname', 'realpath', 'readlink'],
    summary: 'strip directory and suffix from filenames',
    synopsis: ['basename PATH [SUFFIX]', 'dirname PATH', 'realpath PATH', 'readlink [-f] PATH'],
    description: ['Extracts the final filename component, parent directory path, or canonical resolved virtual path.'],
    seeAlso: 'pwd(1), cd(1)',
  },
  {
    name: 'rev',
    section: '1',
    summary: 'reverse lines characterwise',
    synopsis: ['rev [FILE...]'],
    description: ['Copies the specified files or standard input to standard output, reversing the order of characters in every line.'],
    seeAlso: 'tr(1), sort(1)',
  },
  {
    name: 'bash',
    section: '1',
    aliases: ['sh'],
    summary: 'GNU Bourne-Again SHell',
    synopsis: ['bash [SCRIPT]', 'bash -c COMMAND'],
    description: ['Executes commands read from standard input, a script file, or the -c command string. Supports pipes, redirections (>, >>, 2>/dev/null), command substitution $(...), and for loops.'],
    options: [{ flag: '-c STRING', desc: 'Read and execute commands from STRING.' }],
    examples: ['bash script.sh', 'bash -c "ls -la"'],
    seeAlso: 'echo(1), env(1), export(1)',
  },
  {
    name: 'echo',
    section: '1',
    summary: 'display a line of text',
    synopsis: ['echo [OPTION]... [STRING]...'],
    description: ['Echo the STRING(s) to standard output.'],
    options: [
      { flag: '-n', desc: 'Do not output the trailing newline.' },
      { flag: '-e', desc: 'Enable interpretation of backslash escapes (\\n, \\t).' },
    ],
    seeAlso: 'bash(1), cat(1)',
  },
  {
    name: 'seq',
    section: '1',
    summary: 'print a sequence of numbers',
    synopsis: ['seq [FIRST [INCREMENT]] LAST'],
    description: ['Print numbers from FIRST to LAST, in steps of INCREMENT (default 1).'],
    examples: ['seq 1 10', 'seq 0 2 20'],
    seeAlso: 'bash(1)',
  },
  {
    name: 'crontab',
    section: '1',
    summary: 'maintain crontab files for individual users',
    synopsis: ['crontab [-l]'],
    description: ['Inspects scheduled cron jobs configured on the host (/etc/cron.d).'],
    options: [{ flag: '-l', desc: 'Display the current crontab schedules on standard output.' }],
    seeAlso: 'crontab(5), cron(8)',
  },
  {
    name: 'crontab',
    section: '5',
    summary: 'tables for driving cron',
    synopsis: ['/etc/cron.d/*'],
    description: [
      'A crontab file contains instructions to the cron(8) daemon of the general form: "run this command at this time on this date".',
      'Fields: minute hour day-of-month month day-of-week [user] command.',
    ],
    seeAlso: 'crontab(1), cron(8)',
  },
  {
    name: 'cron',
    section: '8',
    summary: 'daemon to execute scheduled commands',
    synopsis: ['cron'],
    description: ['Lists configured system cron entries under /etc/cron.d and executes Bandit24 spool scripts placed in /var/spool/bandit24/foo.'],
    seeAlso: 'crontab(1), crontab(5)',
  },
  {
    name: 'sudo',
    section: '8',
    summary: 'execute a command as another user',
    synopsis: ['sudo COMMAND [ARG...]'],
    description: ['Permits an authorized user to execute a command as the superuser or another user (often used before package installation commands).'],
    examples: ['sudo apt install blender'],
    seeAlso: 'apt(8), id(1)',
  },
  {
    name: 'apt',
    section: '8',
    aliases: ['apt-get'],
    summary: 'command-line package interface',
    synopsis: ['apt update', 'apt install PACKAGE...', 'apt remove PACKAGE...'],
    description: ['High-level commandline interface for the package management system. Supports installing Blender, OpenCode, and browsing virtual packages.'],
    examples: ['sudo apt update && sudo apt install blender', 'apt install opencode'],
    seeAlso: 'brew(1), npm(1), blender(1), opencode(1)',
  },
  {
    name: 'brew',
    section: '1',
    aliases: ['snap', 'flatpak', 'dnf', 'pacman', 'pkg'],
    summary: 'package manager for installing CLI tools and applications',
    synopsis: ['brew install PACKAGE', 'brew remove PACKAGE', 'brew list'],
    description: ['Installs, lists, or removes packages in the virtual environment (such as blender and opencode).'],
    examples: ['brew install blender', 'brew install opencode'],
    seeAlso: 'apt(8), npm(1)',
  },
  {
    name: 'npm',
    section: '1',
    aliases: ['bun', 'pnpm'],
    summary: 'JavaScript package manager',
    synopsis: ['npm install -g opencode-ai'],
    description: ['Installs Node/JS packages globally into the virtual environment, including opencode-ai.'],
    examples: ['npm i -g opencode-ai'],
    seeAlso: 'opencode(1), curl(1)',
  },
  {
    name: 'which',
    section: '1',
    summary: 'locate a command',
    synopsis: ['which PROGRAM...'],
    description: ['Shows the full path of shell commands or installed binaries in PATH.'],
    examples: ['which opencode', 'which blender', 'which ssh'],
    seeAlso: 'whereis(1)',
  },
  {
    name: 'whereis',
    section: '1',
    summary: 'locate the binary, source, and manual page files for a command',
    synopsis: ['whereis NAME...'],
    description: ['Locates binary and shared locations for a command or installed application.'],
    seeAlso: 'which(1), man(1)',
  },
  {
    name: 'whoami',
    section: '1',
    summary: 'print effective user name',
    synopsis: ['whoami'],
    description: ['Print the user name associated with the current effective user ID.'],
    seeAlso: 'id(1), hostname(1)',
  },
  {
    name: 'id',
    section: '1',
    summary: 'print real and effective user and group IDs',
    synopsis: ['id'],
    description: ['Print user and group information for the current user.'],
    seeAlso: 'whoami(1)',
  },
  {
    name: 'hostname',
    section: '1',
    summary: 'show the system host name',
    synopsis: ['hostname'],
    description: ['Displays the hostname of the active local or remote virtual host.'],
    seeAlso: 'uname(1), whoami(1)',
  },
  {
    name: 'uname',
    section: '1',
    summary: 'print system information',
    synopsis: ['uname [-a]'],
    description: ['Print runtime and virtual machine architecture information.'],
    options: [{ flag: '-a', desc: 'Print all information (OS, hostname, kernel tag, architecture).' }],
    seeAlso: 'hostname(1)',
  },
  {
    name: 'uptime',
    section: '1',
    summary: 'tell how long the system has been running',
    synopsis: ['uptime'],
    description: ['Displays current time, simulated uptime, active SSH stack depth, and load average.'],
    seeAlso: 'uname(1)',
  },
  {
    name: 'env',
    section: '1',
    summary: 'print environment variables',
    synopsis: ['env'],
    description: ['Prints all exported environment variables in the active shell frame.'],
    seeAlso: 'export(1), bash(1)',
  },
  {
    name: 'export',
    section: '1',
    summary: 'set export attribute for shell variables',
    synopsis: ['export NAME=VALUE ...'],
    description: ['Sets environment variables for the current shell frame (for example MANPAGER=cat or EDITOR=vim).'],
    seeAlso: 'env(1)',
  },
  {
    name: 'history',
    section: '1',
    summary: 'display command history list',
    synopsis: ['history'],
    description: ['Displays the numbered command history for the current terminal tab.'],
    seeAlso: 'bash(1)',
  },
  {
    name: 'clear',
    section: '1',
    summary: 'clear the terminal screen',
    synopsis: ['clear'],
    description: ['Clears the scrollback buffer of the current terminal tab (also bound to Ctrl+L).'],
  },
  {
    name: 'exit',
    section: '1',
    aliases: ['logout'],
    summary: 'cause the shell or SSH session to exit',
    synopsis: ['exit', 'logout'],
    description: ['Closes the current remote SSH frame and returns to the previous host in the SSH stack.'],
    seeAlso: 'ssh(1)',
  },
  {
    name: 'resetfs',
    section: '1',
    summary: 'restore virtual filesystems to factory defaults',
    synopsis: ['resetfs'],
    description: ['Resets all virtual filesystems across local and lab hosts back to their initial clean state.'],
  },
  {
    name: 'blender',
    section: '1',
    summary: 'a full-featured 3D creation suite',
    synopsis: ['blender [OPTIONS]'],
    description: [
      'Launches the interactive 3D viewport when installed (e.g. via "sudo apt install blender"), or executes headless CLI render/inspection options.',
    ],
    options: [
      { flag: '-v, --version', desc: 'Print Blender version and exit.' },
      { flag: '-b -f 1', desc: 'Background headless render frame 1 to ~/render_0001.png.' },
    ],
    seeAlso: 'apt(8), brew(1)',
  },
  {
    name: 'opencode',
    section: '1',
    aliases: ['open-code'],
    summary: 'terminal-native AI coding workspace TUI',
    synopsis: ['opencode [OPTIONS]'],
    description: [
      'Launches the full-screen OpenCode TUI (when installed via "curl -fsSL https://opencode.ai/install | bash", npm, or brew) with timeline diffs, @ file autocomplete, ! shell runner, Build/Plan modes, Ctrl+P palette, and themes.',
    ],
    options: [{ flag: '-v, --version', desc: 'Print OpenCode version and exit.' }],
    seeAlso: 'curl(1), npm(1)',
  },
];

export function findManEntries(topic: string, section?: string): ManEntry[] {
  // Handle forms like "crontab(5)" or "ls.1"
  let targetName = topic.trim();
  let explicitSection = section;

  const parenMatch = targetName.match(/^(.+)\((\d+)\)$/);
  if (parenMatch) {
    targetName = parenMatch[1];
    explicitSection = parenMatch[2];
  } else {
    const dotMatch = targetName.match(/^(.+)\.(\d+)$/);
    if (dotMatch) {
      targetName = dotMatch[1];
      explicitSection = dotMatch[2];
    }
  }

  const lower = targetName.toLowerCase();
  const matches = MAN_ENTRIES.filter((entry) => {
    const nameMatches =
      entry.name.toLowerCase() === lower ||
      Boolean(entry.aliases?.some((a) => a.toLowerCase() === lower));
    if (!nameMatches) return false;
    if (explicitSection) return entry.section === explicitSection;
    return true;
  });

  // Standard priority order: 1, 8, 5
  const priority = (s: string) => (s === '1' ? 0 : s === '8' ? 1 : 2);
  return matches.sort((a, b) => priority(a.section) - priority(b.section));
}

export function formatManPageText(entry: ManEntry): string {
  const headerToken = `${entry.name.toUpperCase()}(${entry.section})`;
  const centerLabel = SECTION_LABELS[entry.section] || 'General Commands Manual';
  const totalWidth = 76;
  const padLeft = Math.max(2, Math.floor((totalWidth - headerToken.length * 2 - centerLabel.length) / 2));
  const padRight = Math.max(2, totalWidth - headerToken.length * 2 - centerLabel.length - padLeft);
  const topHeader = `${headerToken}${' '.repeat(padLeft)}${centerLabel}${' '.repeat(padRight)}${headerToken}`;

  const lines: string[] = [topHeader, ''];

  lines.push('NAME');
  lines.push(`       ${entry.name} - ${entry.summary}`);
  lines.push('');

  lines.push('SYNOPSIS');
  for (const s of entry.synopsis) {
    lines.push(`       ${s}`);
  }
  lines.push('');

  lines.push('DESCRIPTION');
  for (const p of entry.description) {
    lines.push(`       ${p}`);
    lines.push('');
  }

  if (entry.options && entry.options.length > 0) {
    lines.push('OPTIONS');
    for (const opt of entry.options) {
      lines.push(`       ${opt.flag}`);
      lines.push(`              ${opt.desc}`);
    }
    lines.push('');
  }

  if (entry.examples && entry.examples.length > 0) {
    lines.push('EXAMPLES');
    for (const ex of entry.examples) {
      lines.push(`       $ ${ex}`);
    }
    lines.push('');
  }

  if (entry.seeAlso) {
    lines.push('SEE ALSO');
    lines.push(`       ${entry.seeAlso}`);
    lines.push('');
  }

  lines.push(`RelayOS Manual                    2026-12-16                  ${headerToken}`);
  return lines.join('\n');
}

export function searchApropos(keyword: string): ManEntry[] {
  const q = keyword.toLowerCase();
  return MAN_ENTRIES.filter(
    (entry) =>
      entry.name.toLowerCase().includes(q) ||
      entry.summary.toLowerCase().includes(q) ||
      entry.description.some((d) => d.toLowerCase().includes(q)) ||
      Boolean(entry.aliases?.some((a) => a.toLowerCase().includes(q)))
  );
}
